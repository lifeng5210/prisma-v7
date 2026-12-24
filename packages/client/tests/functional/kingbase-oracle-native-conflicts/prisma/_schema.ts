import testMatrix from '../_matrix'

export default testMatrix.setupSchema(
  ({ provider }) => /* Prisma */ `
  generator client {
    provider = "prisma-client-js"
    output = "../generated/prisma/client"
  }
  datasource db {
    provider = "${provider}"
  }
  model User {
    id Int @id
    email String @unique
    name String?
  }
`,
)
