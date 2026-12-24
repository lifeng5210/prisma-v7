const { version: defaultVersion } = require('./packages/cli/package.json')

const version = process.env.RELEASE_VERSION || defaultVersion

module.exports = [
  {
    path: 'packages/client/runtime/index-browser.js',
    gzip: false,
    brotli: false,
  },
  {
    path: 'packages/client/runtime/index-browser.d.ts',
    gzip: false,
    brotli: false,
  },
  {
    path: 'packages/cli/build/index.js',
    gzip: false,
    brotli: false,
  },
  {
    path: `dist/prisma-kb-${version}.tgz`,
    gzip: false,
    brotli: false,
  },
  {
    path: 'packages/bundle-size/da-workers-libsql/output.tgz',
    gzip: false,
    brotli: false,
  },
  {
    path: 'packages/bundle-size/da-workers-neon/output.tgz',
    gzip: false,
    brotli: false,
  },
  {
    path: 'packages/bundle-size/da-workers-pg/output.tgz',
    gzip: false,
    brotli: false,
  },
  {
    path: 'packages/bundle-size/da-workers-planetscale/output.tgz',
    gzip: false,
    brotli: false,
  },
  {
    path: 'packages/bundle-size/da-workers-d1/output.tgz',
    gzip: false,
    brotli: false,
  },
]
