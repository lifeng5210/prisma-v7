const { readFileSync, readdirSync, writeFileSync } = require('node:fs')
const path = require('node:path')

/**
 * @param {string} directory
 * @param {Record<string, string>} tarballs
 */
function preparePackageManifests(directory, tarballs) {
  let updated = 0
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name)
    if (entry.isDirectory() && !['node_modules', '.git'].includes(entry.name)) {
      updated += preparePackageManifests(file, tarballs)
    } else if (entry.isFile() && (entry.name === 'package.json' || entry.name.endsWith('.package.json'))) {
      const manifest = /** @type {Record<string, Record<string, string>>} */ (JSON.parse(readFileSync(file, 'utf8')))
      let changed = false
      for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
        for (const [name, spec] of Object.entries(manifest[field] || {})) {
          if (Object.hasOwn(tarballs, name) && typeof spec === 'string' && /^(file:)?\/tmp\/[^/]+\.tgz$/.test(spec)) {
            const target = `${spec.startsWith('file:') ? 'file:' : ''}/tmp/${tarballs[name]}`
            if (target !== spec) {
              manifest[field][name] = target
              changed = true
            }
          }
        }
      }
      if (changed) {
        writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n')
        updated++
      }
    }
  }
  return updated
}

module.exports = { preparePackageManifests }

if (require.main === module) {
  const [directory, mapFile] = process.argv.slice(2)
  if (!directory || !mapFile) throw new Error('Expected a fixture directory and local package map')
  const tarballs = /** @type {Record<string, string>} */ (JSON.parse(readFileSync(mapFile, 'utf8')))
  preparePackageManifests(directory, tarballs)
}
