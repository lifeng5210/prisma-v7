import fs from 'node:fs'
import path from 'node:path'

import type { Plugin } from 'esbuild'

// Only the distribution build uses a shared version and client package name.
// Keep the workspace manifests intact for development, tests and upstream merges.
export function kbReleasePlugin(version: string): Plugin {
  const packages = path.resolve(__dirname, '../../../packages')
  return {
    name: 'kb-release',
    setup(build) {
      if (process.cwd() === path.join(packages, 'cli')) {
        // Keep __dirname relative to the installed engine wrapper, not the bundled CLI.
        build.onResolve({ filter: /^@prisma-kb\/engines$/ }, () => ({
          path: '../engines/dist/index.js',
          external: true,
        }))
      }
      build.onLoad({ filter: /[/\\](cli|client|query-plan-executor)[/\\]package\.json$/ }, ({ path: file }) => {
        if (path.dirname(path.dirname(file)) !== packages) return
        const manifest = JSON.parse(fs.readFileSync(file, 'utf8'))
        manifest.version = version
        if (manifest.name === '@prisma-kb/client') manifest.name = 'prisma-kb'
        return { loader: 'json', contents: JSON.stringify(manifest) }
      })
    },
  }
}
