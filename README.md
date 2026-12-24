![Prisma](https://i.imgur.com/h6UIYTu.png)

<div align="center">
  <h1>Prisma KingbaseES</h1>
  <a href="https://www.npmjs.com/package/prisma-kb"><img src="https://img.shields.io/npm/v/prisma-kb.svg?style=flat" /></a>
  <a href="./CONTRIBUTING.md"><img src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-Apache%202-blue" /></a>
  <a href="https://pris.ly/discord"><img alt="Discord" src="https://img.shields.io/discord/937751382725886062?label=Discord"></a>
  <br />
  <br />
  <a href="#快速上手kes-mysql-兼容模式">快速上手</a>
  <span>  •  </span>
  <a href="https://www.prisma.io/">Website</a>
  <span>  •  </span>
  <a href="https://www.prisma.io/docs/">Docs</a>
  <span>  •  </span>
  <a href="https://github.com/prisma/prisma-examples/">Examples</a>
  <span>  •  </span>
  <a href="https://www.prisma.io/blog">Blog</a>
  <span>  •  </span>
  <a href="https://pris.ly/discord?utm_source=github&utm_medium=prisma&utm_content=repo_readme">Discord</a>
  <span>  •  </span>
  <a href="https://pris.ly/x?utm_source=github&utm_medium=prisma&utm_content=repo_readme">Twitter</a>
  <span>  •  </span>
  <a href="https://pris.ly/youtube?utm_source=github&utm_medium=prisma&utm_content=repo_readme">Youtube</a>
  <br />
  <hr />
</div>

## KingbaseES（KB）适配

本仓库是基于 Prisma ORM 7.10.0 的金仓 KingbaseES 社区适配版本。KB 项目使用本节中的包名、命令和配置；下方保留的上游 Prisma 文档使用官方包名。

Prisma 相关依赖只需要安装一个包 `prisma-kb`，其中包含 CLI、Client 运行时和两种金仓适配器。

Kingbase provider 和 SQL 方言支持已包含在适配发行版的配套组件中：CLI 和引擎根据 schema 中的 `kingbase-mysql` 或 `kingbase-oracle` 选择对应连接器及方言；应用导入 `PrismaKbMysql` 或 `PrismaKbOracle`，将适配器通过 `new PrismaClient({ adapter })` 传入客户端。内部依赖和所需引擎由安装流程准备，用户无需手工注册方言或修改框架源码。

| 数据库模式      | Prisma provider   | 驱动适配器       | 适配验证环境    |
| --------------- | ----------------- | ---------------- | --------------- |
| MySQL 兼容模式  | `kingbase-mysql`  | `PrismaKbMysql`  | R3 V009R003C018 |
| Oracle 兼容模式 | `kingbase-oracle` | `PrismaKbOracle` | R2 V009R002C016 |

两个适配器均使用 `kingbasedb` Node.js 驱动。查询由 Rust Query Compiler 编译，通过 TypeScript 查询解释器和驱动适配器执行；迁移和内省使用配套的原生 Schema Engine。

### 快速上手（KES MySQL 兼容模式）

以下流程以 [Prisma 官方 MySQL 快速开始](https://www.prisma.io/docs/v7/prisma-orm/quickstart/mysql) 为基础，安装 `latest` 标签对应的 `prisma-kb` 版本，完成配置、迁移、生成客户端，以及新增用户和关联文章、查询并展示结果。

开始前准备好 Node.js `^20.19 || ^22.12 || >=24.0`、可访问的 KES MySQL 兼容模式实例、一个空的演示数据库和连接账号。本流程已在 Node.js 22.23.2、KES R3 V009R003C018 MySQL 兼容模式下验证。

#### 1. 创建项目并安装依赖

```sh
mkdir hello-prisma-kes
cd hello-prisma-kes
npm init -y
npm install prisma-kb dotenv
npm install --save-dev typescript tsx @types/node
npx tsc --init
```

`prisma-kb` 包含 CLI、客户端运行时和金仓适配器。安装时需要访问 npm 和当前平台的原生 Schema Engine 下载镜像。

使用 pnpm 时，如果安装提示跳过了 `prisma-kb` 的构建脚本，可在 `pnpm approve-builds` 中选择该包，允许安装脚本下载当前平台的 Schema Engine。

#### 2. 启用 ESM 并配置 TypeScript

在 `package.json` 现有内容中添加以下字段，保留已有依赖及其他字段：

```json
{
  "type": "module"
}
```

将 `tsconfig.json` 替换为以下配置：

```json
{
  "compilerOptions": {
    "module": "ESNext",
    "moduleResolution": "bundler",
    "target": "ES2023",
    "strict": true,
    "esModuleInterop": true,
    "ignoreDeprecations": "6.0",
    "types": ["node"]
  }
}
```

#### 3. 初始化 Prisma 项目

以下命令均在新项目 `hello-prisma-kes` 根目录执行：

```sh
npx prisma-kb init --datasource-provider kingbase-mysql --output ../generated/prisma
```

`--datasource-provider` 指定初始化项目的数据库类型，本次适配新增以下取值：

| 参数值            | 对应数据库模式      |
| ----------------- | ------------------- |
| `kingbase-mysql`  | KES MySQL 兼容模式  |
| `kingbase-oracle` | KES Oracle 兼容模式 |

初始化后会创建 `prisma/schema.prisma`、`prisma.config.ts` 和 `.env`。客户端稍后生成到项目根目录的 `generated/prisma`。

#### 4. 配置数据库连接

编辑 `.env`，将账号、密码、地址、端口和数据库名替换为实际连接信息：

```dotenv
DATABASE_URL="kingbase-mysql://USER:PASSWORD@HOST:PORT/kes_demo?schema=public"
```

使用 `kingbase-mysql://` 协议和金仓实例实际端口，验证环境的端口为 `54326`。密码中的 `@`、`#`、`%` 等特殊字符需要做 URL 编码，`.env` 应加入 `.gitignore`。

将 `prisma.config.ts` 替换为以下内容：

```ts
import 'dotenv/config'
import { defineConfig } from 'prisma-kb/config'

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env['DATABASE_URL'] },
})
```

`migrate dev` 会使用影子库检查迁移，账号需具备建库和建表权限。没有建库权限时，请管理员准备影子库，并在 `prisma.config.ts` 的 `datasource` 中配置 `shadowDatabaseUrl`。

#### 5. 准备客户端连接代码

在项目根目录创建 `lib` 文件夹，新建 `lib/prisma.ts`：

```ts
import 'dotenv/config'
import { PrismaKbMysql } from 'prisma-kb'
import { PrismaClient } from '../generated/prisma/client'

const connectionString = process.env.DATABASE_URL
if (!connectionString) throw new Error('请先配置 DATABASE_URL')

const adapter = new PrismaKbMysql(connectionString)
export const prisma = new PrismaClient({ adapter })
```

`PrismaKbMysql` 读取同一条 `DATABASE_URL`。`PrismaClient` 使用第 7 步生成的本项目客户端。

#### 6. 定义数据模型

将 `prisma/schema.prisma` 替换为以下内容。沿用官方 User／Post 结构，一个用户可以关联多篇文章：

```prisma
generator client {
  provider = "prisma-client"
  output   = "../generated/prisma"
}

datasource db {
  provider = "kingbase-mysql"
}

model User {
  id    Int     @id @default(autoincrement())
  email String  @unique
  name  String?
  posts Post[]
}

model Post {
  id        Int     @id @default(autoincrement())
  title     String
  content   String? @db.Text
  published Boolean @default(false)
  author    User    @relation(fields: [authorId], references: [id])
  authorId  Int
}
```

#### 7. 迁移建表并生成客户端

```sh
npx prisma-kb migrate dev --name init
npx prisma-kb generate
```

迁移完成后，数据库中会有 `User`、`Post` 表和迁移记录，本地会生成 `prisma/migrations/<时间戳>_init/migration.sql` 和 `generated/prisma/client.ts`。终端显示数据库与模型同步，以及 `Generated Prisma Client` 后，继续执行首次查询。

`migrate dev` 用于开发环境，本流程应在空的演示库中执行。

#### 8. 编写示例脚本

在项目根目录新建 `script.ts`，先创建 Alice 和一篇 Hello World 文章，再查询全部用户及各自的文章：

```ts
import { prisma } from './lib/prisma'

async function main() {
  const user = await prisma.user.create({
    data: {
      name: 'Alice',
      email: 'alice@prisma.io',
      posts: {
        create: {
          title: 'Hello World',
          content: 'This is my first post!',
          published: true,
        },
      },
    },
    include: {
      posts: true,
    },
  })
  console.log('Created user:', user)

  // 查询全部用户，同时返回各自关联的文章
  const allUsers = await prisma.user.findMany({
    include: {
      posts: true,
    },
  })
  console.log('All users:', JSON.stringify(allUsers, null, 2))
}

main()
  .then(async () => {
    await prisma.$disconnect()
  })
  .catch(async (e) => {
    console.error(e)
    await prisma.$disconnect()
    process.exit(1)
  })
```

#### 9. 运行并查看输出

```sh
npx tsx script.ts
```

空库首次执行时，输出示意如下，主键以数据库实际生成结果为准：

```text
Created user: {
  id: 1, email: 'alice@prisma.io', name: 'Alice',
  posts: [{
    id: 1, title: 'Hello World',
    content: 'This is my first post!',
    published: true, authorId: 1
  }]
}
All users: [
  {
    "id": 1,
    "email": "alice@prisma.io",
    "name": "Alice",
    "posts": [
      {
        "id": 1,
        "title": "Hello World",
        "content": "This is my first post!",
        "published": true,
        "authorId": 1
      }
    ]
  }
]
```

`posts` 数组包含 Alice 的文章，表明新增和关联查询均成功。示例数据会保留，重复运行前需更换 `email` 或清理本次记录，否则会触发唯一键冲突。

可通过以下命令检查发行版本：

```sh
npx prisma-kb version --json
```

输出中可查看当前安装的版本和对应的引擎修订号。

#### 切换到 Oracle 兼容模式

新建 Oracle 兼容模式项目时，将第 3 步的初始化命令改为：

```sh
npx prisma-kb init --datasource-provider kingbase-oracle --output ../generated/prisma
```

后续步骤使用 `provider = "kingbase-oracle"` 和 `kingbase-oracle://USER:PASSWORD@HOST:PORT/DATABASE?schema=SCHEMA` 连接地址，将示例中 `Post.content` 的原生类型由 `@db.Text` 改为 `@db.Clob`，并在 `lib/prisma.ts` 中使用 `PrismaKbOracle` 适配器：

```ts
import { PrismaKbOracle } from 'prisma-kb'

const adapter = new PrismaKbOracle(process.env.DATABASE_URL!)
```

建议为两种兼容模式分别创建示例项目和空演示数据库。`init` 只在新项目中执行一次；已有项目应直接修改模型、连接地址和适配器，已有迁移文件也需与目标数据库模式匹配。

`PrismaKb` 和 `PrismaKbOptions` 分别保留为 `PrismaKbMysql` 和 `PrismaKbMysqlOptions` 的兼容别名。`db pull`、`migrate`、`generate` 和 `validate` 等 CLI 操作使用 `prisma-kb` 命令。

### 使用限制

Prisma Studio 不支持这两个 Kingbase provider。

### 全文检索

两个模式的 `search` 和 `_relevance.search` 都接受金仓原生 `tsquery` 表达式。参数原样传递，不转换 MySQL Boolean Mode 表达式。

```ts
await prisma.user.findMany({
  where: { name: { search: 'John & !Smith' } },
  orderBy: { _relevance: { fields: ['name'], search: 'John | April', sort: 'desc' } },
})
```

使用 `&` 表示 AND、`|` 表示 OR、`!` 表示 NOT、`<->` 表示短语、`:*` 表示前缀匹配；无效表达式由数据库报错。MySQL 兼容模式使用固定的 `simple` 配置，与 Prisma 管理的 `@@fulltext` 索引保持一致。Oracle 兼容模式使用数据库默认配置，不提供 `@@fulltext`；两种模式的分词和相关性分数可能不同。

### 源码构建

以下步骤用于适配开发和自行构建发行包。

```sh
git clone --branch 7.10.0_kingbase https://github.com/king-db/prisma-orm-kingbase.git
cd prisma-orm-kingbase
```

本仓库开发推荐 Node.js 24，使用根 `package.json` 固定的 pnpm 11.13.1。安装依赖并构建：

```sh
pnpm install
pnpm build
```

### KES 功能回归

完成上述依赖安装和源码构建后，在仓库根目录的 `.db.env` 中配置测试连接。使用专用测试数据库，测试账号需具备创建和清理测试对象的权限。将占位内容替换为实际连接信息，保留 `schema=PRISMA_DB_NAME`，测试框架会为各组用例替换 schema 名称。

```dotenv
TEST_FUNCTIONAL_KINGBASE_MYSQL_URI="kingbase-mysql://USER:PASSWORD@HOST:PORT/TEST_DATABASE?schema=PRISMA_DB_NAME"
TEST_FUNCTIONAL_KINGBASE_ORACLE_URI="kingbase-oracle://USER:PASSWORD@HOST:PORT/TEST_DATABASE?schema=PRISMA_DB_NAME"
```

在仓库根目录，分别运行两种兼容模式的功能测试。

```sh
# KES MySQL 兼容模式
pnpm --filter @prisma-kb/client test:functional:code --adapter js_kb_mysql

# KES Oracle 兼容模式
pnpm --filter @prisma-kb/client test:functional:code --adapter js_kb_oracle
```

`--adapter` 本次适配新增的取值如下：

| 参数值         | 对应数据库模式      |
| -------------- | ------------------- |
| `js_kb_mysql`  | KES MySQL 兼容模式  |
| `js_kb_oracle` | KES Oracle 兼容模式 |

这些命令运行 `packages/client/tests/functional` 中矩阵已接入对应 KES 适配器的常规功能用例，不包含 TypeScript 类型检查。未另外指定生成器时，默认使用传统生成器 `prisma-client-js`；独立的 `relationMode` 关联矩阵需另行运行。终端会显示通过、失败、跳过和待实现数量。独立测试项目 `prisma7-kes-tests` 的方案用例需在该项目目录另行执行。

适配器连接、参数转换及错误映射的单元测试可在仓库根目录运行。

```sh
pnpm --filter @prisma-kb/adapter-kb test
```

### 框架打包与发布

本仓库统一发布一个 npm 包 `prisma-kb`，包含 CLI、客户端运行时和两种金仓适配器。代码修改完成并通过所需回归测试后，确认 npm 已登录且具有发布权限，在仓库根目录执行：

```sh
RELEASE_VERSION=7.10.0-kb.9 CUSTOM_DIST_TAG=latest pnpm run publish-all
```

`7.10.0-kb.9` 仅为示例，请替换为本次尚未发布过的新版本。`RELEASE_VERSION` 指定统一包版本，不设置时读取 `packages/cli/package.json`；`CUSTOM_DIST_TAG` 指定 npm 标签，默认是 `latest`。

这一条命令会依次完成：

1. 安装依赖并更新 lockfile。
2. 编译所需模块，生成 `dist/prisma-kb-<版本>.tgz`。
3. 在临时项目安装这个压缩包，验证包导出、CLI、客户端生成器和配套 Wasm 等内容，需要访问 npm 和原生引擎下载镜像。
4. 验证成功后，将同一个压缩包以公开包发布到 npm 的指定标签。

构建或安装验证失败时会停止，不会继续发布。发布命令不会自动执行全量 KES 功能回归，回归测试需事先完成。

正式发布只需上述一条命令，不必提前单独执行下列辅助命令：

| 辅助命令                      | 用途                                           |
| ----------------------------- | ---------------------------------------------- |
| `pnpm run pack:kb`            | 只编译、打包，生成 `dist/prisma-kb-<版本>.tgz` |
| `pnpm run test:kb-package`    | 只在临时项目安装并验证已经打好的包             |
| `pnpm run publish-all-dryrun` | 编译、打包、安装验证并模拟发布，不上传到 npm   |

单独执行辅助命令时，同样通过 `RELEASE_VERSION` 指定版本。例如，正式发布前先演练一次：

```sh
RELEASE_VERSION=7.10.0-kb.9 CUSTOM_DIST_TAG=latest pnpm run publish-all-dryrun
```

只修改框架代码、继续使用现有配套引擎时，无需重复发布引擎包。如果同时更新引擎，应先构建并上传原生 Schema Engine 到镜像，再发布新的 `@prisma-kb/engine-bundle`，更新框架的 Wasm 构建依赖和原生引擎修订号，最后回归验证并发布框架包。引擎构建和发布命令见[金仓引擎仓库](https://github.com/king-db/prisma-engines-kingbase/tree/7.10.0_kingbase)。

源码仍保留各工作区包名，但对外统一发布 `prisma-kb`；不要进入 `packages/cli`、`packages/client` 等内部工作区分别发布。

---

## 上游 Prisma 参考文档

下方保留原版 Prisma 的介绍和示例，其中使用官方包名和命令。KES 项目按上方流程安装、使用和发布。

<details>
<summary>展开原版 Prisma 文档</summary>

> **Upstream repository notice:** This is the Prisma ORM 7.x line, maintained on the `v7` branch. The default branch of the upstream repository now hosts [Prisma Next](https://github.com/prisma/prisma/tree/main), a TypeScript rewrite of Prisma ORM. The `prisma` and `@prisma/*` packages on npm are published from the upstream ORM branch.

## What is Prisma?

Prisma ORM is a **next-generation ORM** that consists of these tools:

- [**Prisma Client**](https://www.prisma.io/docs/orm/prisma-client): Auto-generated and type-safe query builder for Node.js & TypeScript
- [**Prisma Migrate**](https://www.prisma.io/docs/orm/prisma-migrate): Declarative data modeling & migration system
- [**Prisma Studio**](https://github.com/prisma/studio): GUI to view and edit data in your database

Prisma Client can be used in _any_ Node.js or TypeScript backend application (including serverless applications and microservices). This can be a [REST API](https://www.prisma.io/docs/concepts/overview/prisma-in-your-stack/rest), a [GraphQL API](https://www.prisma.io/docs/concepts/overview/prisma-in-your-stack/graphql), a gRPC API, or anything else that needs a database.

**If you need a database to use with Prisma ORM, check out [Prisma Postgres](https://www.prisma.io/docs/getting-started/prisma-orm/quickstart/prisma-postgres?utm_source=github&utm_medium=prisma-readme) or if you are looking for our MCP Server, head [here](https://github.com/prisma/mcp).**

## Getting started

### Quickstart (5min)

The fastest way to get started with Prisma is by following the quickstart guides. You can choose either of two databases:

- [Prisma Postgres](https://www.prisma.io/docs/getting-started/prisma-orm/quickstart/prisma-postgres)
- [SQLite](https://www.prisma.io/docs/getting-started/prisma-orm/quickstart/sqlite)

### Bring your own database

If you already have your own database, you can follow these guides:

- [Add Prisma to an existing project](https://www.prisma.io/docs/getting-started/prisma-orm/add-to-existing-project/postgresql)
- [Set up a new project with Prisma from scratch](https://www.prisma.io/docs/getting-started/setup-prisma/start-from-scratch/relational-databases-typescript-postgresql)

## How Prisma ORM works

This section provides a high-level overview of how Prisma ORM works and its most important technical components. For a more thorough introduction, visit the [Prisma documentation](https://www.prisma.io/docs/).

### The Prisma schema

Every project that uses a tool from the Prisma toolkit starts with a [Prisma schema file](https://www.prisma.io/docs/orm/prisma-schema). The Prisma schema allows developers to define their _application models_ in an intuitive data modeling language and configure _generators_.

```prisma
// Data source
datasource db {
  provider = "postgresql"
}

// Generator
generator client {
  provider = "prisma-client"
  output   = "../generated"
}

// Data model
model Post {
  id        Int     @id @default(autoincrement())
  title     String
  content   String?
  published Boolean @default(false)
  author    User?   @relation(fields:  [authorId], references: [id])
  authorId  Int?
}

model User {
  id    Int     @id @default(autoincrement())
  email String  @unique
  name  String?
  posts Post[]
}
```

In this schema, you configure three things:

- **Data source**: Specifies your database type and thus defines the features and data types you can use in the schema
- **Generator**: Indicates that you want to generate Prisma Client
- **Data model**: Defines your application models

### `prisma.config.ts`

Database connection details are defined via [`prisma.config.ts`](https://www.prisma.io/docs/orm/prisma-schema/prisma-config-reference).

```ts
import { defineConfig } from 'prisma/config'

export default defineConfig({
  datasource: {
    url: 'postgres://...',
  },
})
```

If you store the database connection string in `process.env`, an `env` function can help you access it in a type safe way and throw an error if it is missing at run time:

```ts
import { defineConfig, env } from 'prisma/config'

export default defineConfig({
  datasource: {
    url: env('DATABASE_URL'),
  },
})
```

Prisma ORM does not load the `.env` files for you automatically. If you want to populate the environment variables from a `.env` file, consider using a package such as [`dotenv`](https://www.npmjs.com/package/dotenv) or [`@dotenvx/dotenvx`](https://www.npmjs.com/package/@dotenvx/dotenvx).

The configuration file may look like this in that case:

```ts
import 'dotenv/config'
import { defineConfig, env } from 'prisma/config'

export default defineConfig({
  datasource: {
    url: env('DATABASE_URL'),
  },
})
```

To start a local PostgreSQL development server without using Docker and without any configuration, run `prisma dev`:

```sh
npx prisma dev
```

Alternatively, spin up an instant Prisma Postgres® database in the cloud:

```sh
npx create-db --interactive
```

---

### The Prisma data model

On this page, the focus is on the data model. You can learn more about [Data sources](https://www.prisma.io/docs/orm/prisma-schema/overview/data-sources) and [Generators](https://www.prisma.io/docs/orm/prisma-schema/overview/generators) on the respective docs pages.

#### Functions of Prisma models

The data model is a collection of [models](https://www.prisma.io/docs/orm/prisma-schema/data-model/models). A model has two major functions:

- Represent a table in the underlying database
- Provide the foundation for the queries in the Prisma Client API

#### Getting a data model

There are two major workflows for "getting" a data model into your Prisma schema:

- Generate the data model from [introspecting](https://www.prisma.io/docs/orm/prisma-schema/introspection) a database
- Manually writing the data model and mapping it to the database with [Prisma Migrate](https://www.prisma.io/docs/orm/prisma-migrate)

Once the data model is defined, you can [generate Prisma Client](https://www.prisma.io/docs/orm/prisma-client/setup-and-configuration/generating-prisma-client) which will expose CRUD and more queries for the defined models. If you're using TypeScript, you'll get full type-safety for all queries (even when only retrieving the subsets of a model's fields).

---

### Accessing your database with Prisma Client

#### Step 1: Install Prisma

First, install Prisma CLI as a development dependency and Prisma Client:

```
npm install prisma --save-dev
npm install @prisma/client
```

#### Step 2: Set up your Prisma schema

Ensure your Prisma schema includes a `generator` block with an `output` path specified:

```prisma
generator client {
  provider = "prisma-client"
  output   = "../generated"
}

datasource db {
  provider = "postgresql"  // mysql (incl. mariadb), sqlite, sqlserver, mongodb or cockroachdb
}
```

#### Step 3: Configure Prisma Config

Configure the Prisma CLI using a `prisma.config.ts` file. This file configures Prisma CLI subcommands like `migrate` and `studio`. Create a `prisma.config.ts` file in your project root:

```ts
import { defineConfig, env } from 'prisma/config'

type Env = {
  DATABASE_URL: string
}

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: env<Env>('DATABASE_URL'),
  },
})
```

**Note**: Environment variables from `.env` files are not automatically loaded when using `prisma.config.ts`. You can use `dotenv` by importing `dotenv/config` at the top of your config file. For Bun, `.env` files are automatically loaded.

Learn more about [Prisma Config](https://www.prisma.io/docs/orm/reference/prisma-config-reference) and all available configuration options.

#### Step 4: Generate Prisma Client

Generate Prisma Client with the following command:

```
npx prisma generate
```

This command reads your Prisma schema and _generates_ the Prisma Client code in the location specified by the `output` path in your generator configuration.

After you change your data model, you'll need to manually re-generate Prisma Client to ensure the generated code gets updated:

```
npx prisma generate
```

Refer to the documentation for more information about [&#34;generating the Prisma client&#34;](https://www.prisma.io/docs/orm/prisma-client/setup-and-configuration/generating-prisma-client).

#### Step 5: Use Prisma Client to send queries to your database

Once the Prisma Client is generated, you can import it in your code and send queries to your database.

##### Import and instantiate Prisma Client

You can import and instantiate Prisma Client from the output path specified in your generator configuration. When instantiating the Client, you need to provide a [driver adapter](https://www.prisma.io/docs/orm/core-concepts/supported-databases/database-drivers#how-to-use-driver-adapters) to its constructor. For example, when using PostgreSQL with a driver adapter:

```ts
import { PrismaClient } from './generated/client'
import { PrismaPg } from '@prisma/adapter-pg'

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL })
const prisma = new PrismaClient({ adapter })
```

To load environment variables, you can use `dotenv` by importing `dotenv/config`, use `tsx --env-file=.env`, `node --env-file=.env`, or Bun (which loads `.env` automatically).

Now you can start sending queries via the generated Prisma Client API, here are a few sample queries. Note that all Prisma Client queries return _plain old JavaScript objects_.

Learn more about the available operations in the [Prisma Client docs](https://www.prisma.io/docs/orm/prisma-client) or watch this [demo video](https://www.youtube.com/watch?v=LggrE5kJ75I&list=PLn2e1F9Rfr6k9PnR_figWOcSHgc_erDr5&index=4) (2 min).

##### Retrieve all `User` records from the database

```ts
const allUsers = await prisma.user.findMany()
```

##### Include the `posts` relation on each returned `User` object

```ts
const allUsers = await prisma.user.findMany({
  include: { posts: true },
})
```

##### Filter all `Post` records that contain `"prisma"`

```ts
const filteredPosts = await prisma.post.findMany({
  where: {
    OR: [{ title: { contains: 'prisma' } }, { content: { contains: 'prisma' } }],
  },
})
```

##### Create a new `User` and a new `Post` record in the same query

```ts
const user = await prisma.user.create({
  data: {
    name: 'Alice',
    email: 'alice@prisma.io',
    posts: {
      create: { title: 'Join us for Prisma Day 2021' },
    },
  },
})
```

##### Update an existing `Post` record

```ts
const post = await prisma.post.update({
  where: { id: 42 },
  data: { published: true },
})
```

#### Usage with TypeScript

Note that when using TypeScript, the result of this query will be _statically typed_ so that you can't accidentally access a property that doesn't exist (and any typos are caught at compile-time). Learn more about leveraging Prisma Client's generated types on the [Advanced usage of generated types](https://www.prisma.io/docs/orm/prisma-client/type-safety/operating-against-partial-structures-of-model-types) page in the docs.

## Community

Prisma has a large and supportive [community](https://www.prisma.io/community) of enthusiastic application developers. You can join us on [Discord](https://pris.ly/discord) and here on [GitHub](https://github.com/prisma/prisma/discussions).

## Badges

[![Made with Prisma](https://made-with.prisma.io/dark.svg)](https://prisma.io) [![Made with Prisma](https://made-with.prisma.io/indigo.svg)](https://prisma.io)

Built something awesome with Prisma? 🌟 Show it off with these [badges](https://github.com/prisma/presskit?tab=readme-ov-file#badges), perfect for your readme or website.

```
[![Made with Prisma](https://made-with.prisma.io/dark.svg)](https://prisma.io)
```

```
[![Made with Prisma](https://made-with.prisma.io/indigo.svg)](https://prisma.io)
```

## Security

If you have a security issue to report, please contact us at [security@prisma.io](mailto:security@prisma.io?subject=[GitHub]%20Prisma%202%20Security%20Report%20).

## Support

### Ask a question about Prisma

You can ask questions and initiate [discussions](https://github.com/prisma/prisma/discussions/) about Prisma-related topics in the `prisma` repository on GitHub.

👉 [**Ask a question**](https://github.com/prisma/prisma/discussions/new)

### Create a bug report for Prisma

If you see an error message or run into an issue, please make sure to create a bug report! You can find [best practices for creating bug reports](https://www.prisma.io/docs/guides/other/troubleshooting-orm/creating-bug-reports) (like including additional debugging output) in the docs.

👉 [**Create bug report**](https://pris.ly/prisma-prisma-bug-report)

### Submit a feature request

If Prisma currently doesn't have a certain feature, be sure to check out the [roadmap](https://www.prisma.io/docs/more/roadmap) to see if this is already planned for the future.

If the feature on the roadmap is linked to a GitHub issue, please make sure to leave a 👍 reaction on the issue and ideally a comment with your thoughts about the feature!

👉 [**Submit feature request**](https://github.com/prisma/prisma/issues/new?assignees=&labels=&template=feature_request.md&title=)

## Contributing

Refer to our [contribution guidelines](https://github.com/prisma/prisma/blob/v7/CONTRIBUTING.md) and [Code of Conduct for contributors](https://github.com/prisma/prisma/blob/v7/CODE_OF_CONDUCT.md).

## Tests Status

- Prisma Tests Status:
  [![Prisma Tests Status](https://github.com/prisma/prisma/actions/workflows/test.yml/badge.svg?branch=v7)](https://github.com/prisma/prisma/actions/workflows/test.yml?query=branch%3Av7)

Scheduled CI is currently disabled across the ORM repos; test workflows run on push, pull request, and manual `workflow_dispatch`. See the [Actions tab](https://github.com/prisma/prisma/actions) for recent runs.

</details>
