import { idForProvider } from '../../_utils/idForProvider'
import testMatrix from '../_matrix'

export default testMatrix.setupSchema(({ provider }) => {
  return /* Prisma */ `
    generator client {
      provider = "prisma-client-js"
      output   = "../generated/prisma/client"
    }

    datasource db {
      provider = "${provider}"
    }

    model TestModel {
      id       ${idForProvider(provider)}
      uint1  Bytes?   @db.Bit(1)
      uint64 Bytes?   @db.Bit(64)
      uint7  Bytes?   @db.Bit(7)
      uint9  Bytes?   @db.Bit(9)
      uint17 Bytes?   @db.Bit(17)
      bool1  Boolean? @db.Bit(1)
      bool2  Boolean? @db.Bit(1)
    }
  `
})
