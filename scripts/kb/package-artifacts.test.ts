import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const require = createRequire(import.meta.url)
const { preparePackageManifests } = require('../../packages/client/tests/e2e/_utils/prepare-packages.cjs') as {
  preparePackageManifests: (directory: string, tarballs: Record<string, string>) => number
}

const sizeConfig = require.resolve('../../.size-limit.cjs')
let directory: string

function fixture(file: string, manifest: Record<string, unknown>) {
  const path = join(directory, file)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(manifest))
  return () => JSON.parse(readFileSync(path, 'utf8')) as Record<string, Record<string, string>>
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'prisma-package-artifacts-'))
})

afterEach(() => {
  rmSync(directory, { recursive: true, force: true })
  delete require.cache[sizeConfig]
  vi.unstubAllEnvs()
})

describe('E2E local package installation', () => {
  test('updates nested manifests and templates to the mounted package versions', () => {
    const manifest = fixture('nested/original.package.json', {
      dependencies: { '@prisma-kb/client': 'file:/tmp/prisma-kb-client-old.tgz' },
      devDependencies: { 'prisma-kb': '/tmp/prisma-kb-old.tgz' },
      optionalDependencies: { '@prisma/config': '/tmp/prisma-config-old.tgz' },
    })
    expect(
      preparePackageManifests(directory, {
        '@prisma-kb/client': 'prisma-kb-client-current.tgz',
        'prisma-kb': 'prisma-kb-current.tgz',
        '@prisma/config': 'prisma-config-current.tgz',
      }),
    ).toBe(1)
    expect(manifest()).toEqual({
      dependencies: { '@prisma-kb/client': 'file:/tmp/prisma-kb-client-current.tgz' },
      devDependencies: { 'prisma-kb': '/tmp/prisma-kb-current.tgz' },
      optionalDependencies: { '@prisma/config': '/tmp/prisma-config-current.tgz' },
    })
  })

  test('preserves registry versions and unrelated paths used by dependency scenarios', () => {
    const original = {
      dependencies: { 'prisma-kb': '1.2.3', unknown: 'file:/tmp/unknown.tgz' },
      devDependencies: { '@prisma-kb/client': 'file:../custom-client.tgz' },
      peerDependencies: { 'prisma-kb': '^1.0.0' },
      scripts: { test: 'echo /tmp/prisma-kb-old.tgz' },
    }
    const manifest = fixture('package.json', original)
    expect(preparePackageManifests(directory, { 'prisma-kb': 'prisma-kb-current.tgz' })).toBe(0)
    expect(manifest()).toEqual(original)
  })

  test('uses a new version on the next run without changing the source template', () => {
    const source = fixture('source/original.package.json', { dependencies: { 'prisma-kb': '/tmp/old.tgz' } })
    const copy = fixture('container/package.json', source())
    const target = join(directory, 'container')
    expect(preparePackageManifests(target, { 'prisma-kb': 'prisma-kb-first.tgz' })).toBe(1)
    expect(preparePackageManifests(target, { 'prisma-kb': 'prisma-kb-first.tgz' })).toBe(0)
    expect(preparePackageManifests(target, { 'prisma-kb': 'prisma-kb-next.tgz' })).toBe(1)
    expect(copy().dependencies['prisma-kb']).toBe('/tmp/prisma-kb-next.tgz')
    expect(source().dependencies['prisma-kb']).toBe('/tmp/old.tgz')
  })

  test('leaves installed packages and symlink targets untouched', () => {
    const installed = fixture('node_modules/package/package.json', { dependencies: { 'prisma-kb': '/tmp/old.tgz' } })
    const linked = fixture('node_modules/target/package.json', { dependencies: { 'prisma-kb': '/tmp/old.tgz' } })
    symlinkSync(join(directory, 'node_modules/target'), join(directory, 'linked'), 'dir')
    expect(preparePackageManifests(directory, { 'prisma-kb': 'prisma-kb-current.tgz' })).toBe(0)
    expect(installed().dependencies['prisma-kb']).toBe('/tmp/old.tgz')
    expect(linked().dependencies['prisma-kb']).toBe('/tmp/old.tgz')
  })
})

describe('unified package size check', () => {
  test('selects the CLI version by default and checks one distribution archive', () => {
    vi.stubEnv('RELEASE_VERSION', '')
    const { version } = require('../../packages/cli/package.json') as { version: string }
    const checks = require(sizeConfig) as { path: string }[]
    expect(checks.filter(({ path }) => path.startsWith('dist/'))).toEqual([
      { path: `dist/prisma-kb-${version}.tgz`, gzip: false, brotli: false },
    ])
    expect(checks.some(({ path }) => /^packages\/(client|cli)\/.*\.tgz$/.test(path))).toBe(false)
  })

  test('selects exactly the requested release rather than globbing old archives', () => {
    vi.stubEnv('RELEASE_VERSION', '99.0.0-kb.123')
    const checks = require(sizeConfig) as { path: string }[]
    expect(checks.find(({ path }) => path.startsWith('dist/'))?.path).toBe('dist/prisma-kb-99.0.0-kb.123.tgz')
  })
})
