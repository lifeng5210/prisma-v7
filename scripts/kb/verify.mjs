import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const require = createRequire(import.meta.url)

const bundleRequire = createRequire(new URL('../../packages/client/package.json', import.meta.url))
const engineBundle = bundleRequire('@prisma-kb/engine-bundle/package.json')

const version = process.env.RELEASE_VERSION || require('../../packages/cli/package.json').version

const tarball = resolve(process.argv[2] || join(root, 'dist', `prisma-kb-${version}.tgz`))
const cwd = mkdtempSync(join(tmpdir(), 'prisma-kb-verify-'))
const env = { ...process.env, CHECKPOINT_DISABLE: '1', PRISMA_HIDE_UPDATE_MESSAGE: '1' }
for (const key of ['NODE_PATH', 'PRISMA_SCHEMA_ENGINE_BINARY', 'DATABASE_URL', 'NODE_AUTH_TOKEN', 'NPM_TOKEN'])
  delete env[key]
/** @param {string} cmd @param {string[]} args */
const run = (cmd, args) => execFileSync(cmd, args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
/** @param {...string} args */
const node = (...args) => run(process.execPath, args)
/** @param {...string} parts */
const file = (...parts) => join(cwd, ...parts)
/** @param {...string} args */
const cli = (...args) => node(file('node_modules/prisma-kb/build/index.js'), ...args)

try {
  writeFileSync(file('package.json'), JSON.stringify({ private: true, type: 'module' }))
  run('npm', [
    'install',
    '--no-audit',
    '--no-fund',
    '--prefer-offline',
    '--include=prod',
    '--install-strategy=nested',
    '--ignore-scripts=false',
    tarball,
  ])
  /** @type {{ dependencies: Record<string,string> }} */
  const project = JSON.parse(readFileSync(file('package.json')))
  assert.deepEqual(Object.keys(project.dependencies), ['prisma-kb'])
  /** @type {{ packages: Record<string,unknown> }} */
  const lock = JSON.parse(readFileSync(file('package-lock.json')))
  assert.ok(!Object.keys(lock.packages).some((key) => key.includes('node_modules/@prisma-kb/')))
  const pkg = JSON.parse(readFileSync(file('node_modules/prisma-kb/package.json')))
  assert.ok(!existsSync(file('node_modules/@prisma/client-runtime-utils')))
  assert.equal(pkg.version, version)
  assert.equal(pkg.name, 'prisma-kb')
  assert.equal(pkg.prisma.engineBundleVersion, engineBundle.version)
  assert.equal(pkg.prisma.wasmEnginesVersion, engineBundle.prisma.enginesVersion)
  for (const provider of [
    'postgresql',
    'sqlite',
    'mysql',
    'kingbase-mysql',
    'kingbase-oracle',
    'sqlserver',
    'cockroachdb',
  ]) {
    for (const build of ['fast', 'small']) {
      const base = 'query_compiler_' + build + '_bg'
      const original = bundleRequire.resolve(
        '@prisma-kb/engine-bundle/query-compiler-wasm/' + provider + '/' + base + '.wasm',
      )
      assert.deepEqual(
        readFileSync(file('node_modules/prisma-kb/build/' + base + '.' + provider + '.wasm')),
        readFileSync(original),
      )
    }
  }
  assert.deepEqual(
    readFileSync(file('node_modules/prisma-kb/build/prisma_schema_build_bg.wasm')),
    readFileSync(bundleRequire.resolve('@prisma-kb/engine-bundle/prisma-schema-wasm/src/prisma_schema_build_bg.wasm')),
  )
  assert.ok(!pkg.private)
  assert.equal(pkg.prisma.enginesVersion, require('../../packages/engines-version/package.json').prisma.enginesVersion)
  // Every concrete export must exist, including browser and declaration targets.
  /** @param {unknown} target */
  function checkTarget(target) {
    if (typeof target === 'string') {
      if (!target.includes('*')) assert.ok(existsSync(file('node_modules/prisma-kb', target)), target)
      return
    }
    assert.ok(target && typeof target === 'object')
    Object.values(target).forEach(checkTarget)
  }
  checkTarget(pkg.exports)
  checkTarget(pkg.bin)
  assert.ok(existsSync(file('node_modules/.bin/prisma-kb')))
  const info = JSON.parse(cli('version', '--json'))
  assert.equal(info['prisma-kb'], version)
  assert.equal(info['default-engines-hash'], pkg.prisma.enginesVersion)
  assert.ok(info['schema-engine'].includes(pkg.prisma.enginesVersion))

  node(
    '-e',
    `
    const assert = require('node:assert/strict')
    const kb = require('prisma-kb')
    const engines = require('prisma-kb/engines')
    assert.equal(engines.enginesVersion, require('prisma-kb/package.json').prisma.enginesVersion)
    assert.equal(require('node:path').resolve(engines.getEnginesPath()), require('node:path').resolve('node_modules/prisma-kb/engines'))
    assert.equal(kb.PrismaKb, kb.PrismaKbMysql)
    assert.equal(typeof kb.PrismaKbOracle, 'function')
    assert.equal(require('prisma-kb/query-plan-executor').version, require('prisma-kb/package.json').version)
    assert.equal(typeof require('prisma-kb/config').defineConfig, 'function')
  `,
  )
  cli('init', '--no-skills', '--datasource-provider', 'kingbase-mysql', '--output', '../generated/prisma')
  const schema = file('prisma/schema.prisma')
  appendFileSync(
    schema,
    `
model Example {
  id Int @id
}
generator legacy {
  provider = "prisma-client-js"
  compilerBuild = "small"
}
generator custom {
  provider = "prisma-client-js"
  output = "../legacy"
}
`,
  )
  const source = readFileSync(schema, 'utf8')
  for (const mode of ['mysql', 'oracle']) {
    writeFileSync(schema, source.replace('kingbase-mysql', 'kingbase-' + mode))
    writeFileSync(file('.env'), `DATABASE_URL=kingbase-${mode}://localhost/test\n`)
    cli('validate')
    cli('generate')
    assert.match(readFileSync(file('generated/prisma/internal/class.ts'), 'utf8'), /prisma-kb\/runtime\/client/)
    assert.ok(existsSync(file('node_modules/.prisma/client/query_compiler_small_bg.wasm')))
    node(
      '--input-type=module',
      '-e',
      `
      import assert from 'node:assert/strict'
      import { PrismaKbMysql, PrismaKbOracle } from 'prisma-kb'
      import { PrismaClient } from 'prisma-kb/client'
      import { PrismaClient as Custom } from './legacy/index.js'
      for (const item of [PrismaKbMysql, PrismaKbOracle, PrismaClient, Custom]) assert.equal(typeof item, 'function')
      const { Prisma } = await import('prisma-kb/client')
      assert.equal(Prisma.prismaVersion.client, ${JSON.stringify(version)})
      const { wasm } = await import('prisma-kb/runtime/query_compiler_fast_bg.kingbase-${mode}.wasm-base64.mjs')
      assert.ok(WebAssembly.validate(Buffer.from(wasm, 'base64')))
    `,
    )
    console.log(`kingbase-${mode}: CLI, both generators, custom output and Wasm OK`)
  }
  const types = `
import { PrismaKbMysql, PrismaKbOracle, type PrismaConfig } from 'prisma-kb'
import { PrismaClient } from 'prisma-kb/client'
import { defineConfig } from 'prisma-kb/config'
import { Server } from 'prisma-kb/query-plan-executor'
const config: PrismaConfig = defineConfig({ schema: 'prisma/schema.prisma' })
new PrismaClient({ adapter: new PrismaKbOracle('') })
new PrismaKbMysql('')
void Server
`
  writeFileSync(file('check.cts'), types)
  writeFileSync(
    file('check.mts'),
    types +
      `
import { PrismaClient as Generated } from './generated/prisma/client.ts'
import { PrismaClient as Custom } from './legacy/index.js'
new Custom({ adapter: new PrismaKbOracle('') })
new Generated({ adapter: new PrismaKbOracle('') })
`,
  )
  execFileSync(
    process.execPath,
    [
      require.resolve('typescript/bin/tsc'),
      '--strict',
      '--noEmit',
      '--allowImportingTsExtensions',
      '--target',
      'es2022',
      '--module',
      'nodenext',
      '--typeRoots',
      join(root, 'node_modules/@types'),
      '--types',
      'node',
      'check.cts',
      'check.mts',
    ],
    { cwd, env, stdio: 'inherit' },
  )
  console.log(`Verified prisma-kb@${version}: isolated install, engine revision, CommonJS, ESM and TypeScript`)
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
