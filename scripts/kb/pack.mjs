import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import semver from 'semver'

import adapter from '../../packages/adapter-kb/package.json' with { type: 'json' }
import cli from '../../packages/cli/package.json' with { type: 'json' }
import client from '../../packages/client/package.json' with { type: 'json' }
import config from '../../packages/config/package.json' with { type: 'json' }
import utils from '../../packages/driver-adapter-utils-kb/package.json' with { type: 'json' }
import engine from '../../packages/engines/package.json' with { type: 'json' }
import revision from '../../packages/engines-version/package.json' with { type: 'json' }

const root = fileURLToPath(new URL('../../', import.meta.url))
const output = join(root, 'dist')
const { enginesVersion } = revision.prisma
const engineBundlePath = createRequire(new URL('../../packages/client/package.json', import.meta.url)).resolve(
  '@prisma-kb/engine-bundle/package.json',
)
const engineBundle = JSON.parse(readFileSync(engineBundlePath, 'utf8'))
if (engineBundle.version !== client.devDependencies['@prisma-kb/engine-bundle']) {
  throw new Error('Installed engine bundle does not match the pinned build dependency')
}
const version = process.env.RELEASE_VERSION || cli.version
if (!semver.valid(version) || semver.valid(version) !== version || !/^[a-f0-9]{40}$/.test(enginesVersion)) {
  throw new Error('Invalid release version or engine revision')
}

function manifest() {
  /** @type {Record<string, string>} */
  const dependencies = {
    ...cli.dependencies,
    ...client.dependencies,
    ...adapter.dependencies,
    ...engine.dependencies,
    ...utils.dependencies,
    '@prisma/config': config.version,
    dotenv: cli.devDependencies.dotenv,
    'temporal-spec': '0.3.0', // referenced by the executor declaration
  }
  for (const name of [engine.name, utils.name, revision.name]) delete dependencies[name]
  for (const [name, spec] of Object.entries(dependencies)) {
    if (name.startsWith('@prisma-kb/') || !semver.valid(spec)) throw new Error(`Unresolved dependency: ${name}@${spec}`)
  }
  /** @type {Record<string, unknown>} */
  const clientExports = { ...client.exports }
  delete clientExports['./*']
  delete clientExports['./index']
  return {
    name: 'prisma-kb',
    version,
    description: 'Prisma CLI, Client and KingbaseES MySQL and Oracle adapters',
    license: cli.license,
    engines: cli.engines,
    repository: { type: 'git', url: cli.repository.url },
    homepage: cli.homepage,
    bugs: cli.bugs,
    prisma: {
      enginesVersion,
      wasmEnginesVersion: engineBundle.prisma.enginesVersion,
      engineBundleVersion: engineBundle.version,
      prismaCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    },
    bin: cli.bin,
    main: './index.js',
    module: './index.mjs',
    types: './index.d.ts',
    exports: {
      ...clientExports,
      ...cli.exports,
      '.': {
        require: { types: './index.d.ts', default: './index.js' },
        import: { types: './index.d.mts', default: './index.mjs' },
        default: './index.js',
      },
      './client': client.exports['.'],
      './index-browser': { ...client.exports['./index-browser'], types: './default.d.ts' },
      './runtime-utils': { types: './runtime-utils.d.ts', default: './runtime-utils.js' },
      './engines': { types: './engines/dist/index.d.ts', default: './engines/dist/index.js' },
      './runtime/*': './runtime/*',
      './query-plan-executor': { types: './query-plan-executor/index.d.ts', default: './query-plan-executor/index.js' },
    },
    scripts: { preinstall: cli.scripts.preinstall, postinstall: 'node engines/dist/scripts/postinstall.js' },
    dependencies,
    peerDependencies: cli.peerDependencies,
    peerDependenciesMeta: cli.peerDependenciesMeta,
    publishConfig: { access: 'public' },
  }
}

/** @param {string} dir */
function assemble(dir) {
  /** @param {string} source @param {string} target */
  const copy = (source, target) => cpSync(join(root, 'packages', source), join(dir, target), { recursive: true })
  /** @param {string} target @param {string} data */
  const write = (target, data) => writeFileSync(join(dir, target), data)
  // Relocate only exact module specifiers in the assembled files, including emitted declarations.
  /** @param {string} file @param {string} name @param {string} target */
  function relocate(file, name, target) {
    const source = readFileSync(join(dir, file), 'utf8')
    const result = source.replaceAll(`"${name}"`, `"${target}"`).replaceAll(`'${name}'`, `'${target}'`)
    if (result === source) throw new Error(`Missing expected reference to ${name} in ${file}`)
    write(file, result)
  }

  write('package.json', JSON.stringify(manifest(), null, 2) + '\n')
  for (const file of ['LICENSE', 'README.md']) cpSync(join(root, file), join(dir, file))
  for (const file of [
    'config.js',
    'config.d.ts',
    'env.js',
    'preinstall/index.js',
    'scripts/preinstall-entry.js',
    'dist/cli/src/types.d.ts',
  ]) {
    copy('cli/' + file, file)
  }
  // The release CLI is compiled directly into this staging directory.
  // Never overwrite it with a workspace build or include local build metadata.
  cpSync(join(root, 'packages/cli/build'), join(dir, 'build'), {
    recursive: true,
    filter: (file) => basename(file) !== 'cli.js' && !file.endsWith('.meta.json'),
  })
  for (const file of client.files.filter((file) => !['README.md', 'index.js', 'index.d.ts'].includes(file))) {
    copy('client/' + file, file)
  }
  relocate('scripts/default-index.d.ts', '@prisma-kb/client/runtime/client', '../runtime/client.js')
  write('runtime-utils.js', "module.exports = require('@prisma/client-runtime-utils')\n")
  write('runtime-utils.d.ts', "export * from '@prisma/client-runtime-utils'\n")
  write('sql.mjs', "export * from '../.prisma/client/sql/index.mjs'\n")
  // Also support TypeScript projects using classic node module resolution.
  copy('client/default.d.ts', 'client.d.ts')
  copy('client/default.js', 'client.js')

  copy('engines/dist/index.js', 'engines/dist/index.js')
  copy('engines/dist/index.d.ts', 'engines/dist/index.d.ts')
  copy('engines-version/index.d.ts', 'engines/version.d.ts')
  relocate('engines/dist/index.d.ts', '@prisma-kb/engines-version', '../version.js')
  copy('engines/dist/scripts/postinstall.js', 'engines/dist/scripts/postinstall.js')
  write('engines/version.js', "exports.enginesVersion = require('../package.json').prisma.enginesVersion\n")
  relocate('engines/dist/index.js', '@prisma-kb/engines-version', '../version.js')
  relocate('engines/dist/scripts/postinstall.js', '@prisma-kb/engines-version', '../../version.js')

  for (const ext of ['js', 'mjs', 'd.ts', 'd.mts']) {
    const file = 'index.' + ext
    copy('driver-adapter-utils-kb/dist/' + file, 'utils/' + file)
    copy('adapter-kb/dist/' + file, file)
    const js = ext.endsWith('mts') || ext === 'mjs' ? 'mjs' : 'js'
    relocate(file, utils.name, './utils/index.' + js)
    if (ext.startsWith('d.')) {
      write(file, readFileSync(join(dir, file), 'utf8') + "\nexport type { PrismaConfig } from '@prisma/config'\n")
    }
  }
  for (const ext of ['js', 'd.ts']) copy('query-plan-executor/dist/index.' + ext, 'query-plan-executor/index.' + ext)
  const types = 'query-plan-executor/index.d.ts'
  // Hono's internal Data type uses generic typed arrays introduced in TS 5.7.
  // Preserve its ArrayBuffer constraint on supported TS 5.4 projects.
  write(
    types,
    readFileSync(join(dir, types), 'utf8').replaceAll(
      'Uint8Array<ArrayBuffer>',
      '(Uint8Array & { buffer: ArrayBuffer })',
    ),
  )
}

function pack() {
  mkdirSync(output, { recursive: true })
  const dir = mkdtempSync(join(tmpdir(), 'prisma-kb-pack-'))
  try {
    // Rebuild workspace dependencies before consuming their compiled exports.
    // This includes get-dmmf, whose output can still reference the previous Wasm package.
    execFileSync(
      process.execPath,
      [
        createRequire(import.meta.url).resolve('turbo/bin/turbo'),
        'run',
        'build',
        '--concurrency=2',
        '--filter=prisma-kb^...',
        '--filter=@prisma-kb/adapter-kb^...',
        '--filter=@prisma-kb/client^...',
        '--filter=@prisma-kb/query-plan-executor^...',
      ],
      {
        cwd: root,
        env: { ...process.env, DEV: '', WATCH: '', PRISMA_KB_RELEASE_VERSION: '', PRISMA_KB_RELEASE_DIR: '' },
        stdio: 'inherit',
      },
    )
    for (const name of ['driver-adapter-utils-kb', 'adapter-kb', 'engines', 'client', 'query-plan-executor', 'cli']) {
      execFileSync(process.execPath, ['--import', 'tsx', 'helpers/build.ts'], {
        cwd: join(root, 'packages', name),
        env: {
          ...process.env,
          PRISMA_KB_RELEASE_DIR: dir,
          PRISMA_KB_RELEASE_VERSION: version,
          DEV: '',
          WATCH: '',
          IGNORE_EXTERNALS: '',
        },
        stdio: 'inherit',
      })
    }
    assemble(dir)
    const file = execFileSync('npm', ['pack', '--silent', '--ignore-scripts', '--pack-destination', output], {
      cwd: dir,
      encoding: 'utf8',
    }).trim()
    return join(output, file)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const action = process.argv[2]
if (process.argv.length > 3 || (action && !['--dry-run', '--publish'].includes(action))) {
  throw new Error('Expected --dry-run, --publish or no arguments')
}
const tag = process.env.CUSTOM_DIST_TAG || 'latest'
if (!/^[a-z][a-z0-9._-]*$/i.test(tag) || semver.validRange(tag)) throw new Error('Invalid npm tag')

const file = pack()
console.log(file)

if (action) {
  // Test and publish the exact same tarball, never a workspace directory.
  execFileSync(process.execPath, ['scripts/kb/verify.mjs', file], { cwd: root, stdio: 'inherit' })
  const dry = action === '--dry-run' || process.env.DRY_RUN === 'true'
  execFileSync('npm', ['publish', file, '--access', 'public', '--tag', tag, ...(dry ? ['--dry-run'] : [])], {
    cwd: root,
    stdio: 'inherit',
  })
}
