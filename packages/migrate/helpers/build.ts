import { build } from '../../../helpers/compile/build'
import { esmSplitCodeToCjs } from '../../../helpers/compile/plugins/esmSplitCodeToCjs'

void build([
  {
    name: 'default',
    bundle: true,
    emitTypes: true,
    splitting: true,
    external: ['@prisma-kb/engine-bundle/prisma-schema-wasm', '@prisma/schema-engine-wasm'],
    format: 'esm',
    plugins: [esmSplitCodeToCjs],
  },
])
