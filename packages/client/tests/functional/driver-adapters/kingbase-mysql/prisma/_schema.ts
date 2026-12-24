import testMatrix from '../_matrix'

export default testMatrix.setupSchema(
  ({ provider }) => /* Prisma */ `
  generator client {
    provider = "prisma-client-js"
  }

  datasource db {
    provider = "${provider}"
  }

  model JsonFilterItem {
    id      Int  @id
    payload Json
  }
`,
)
