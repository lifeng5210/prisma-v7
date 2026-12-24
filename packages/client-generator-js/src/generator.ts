import path from 'node:path'

import { Generator, GeneratorConfig, GeneratorManifest, GeneratorOptions } from '@prisma/generator'
import { BuiltInProvider, parseEnvValue } from '@prisma/internals'
import { enginesVersion } from '@prisma-kb/engines-version'

import { name as clientPackage, version as clientVersion } from '../../client/package.json'
import { generateClient } from './generateClient'
import { resolvePrismaClient } from './resolvePrismaClient'

type PrismaClientJsGeneratorOptions = {
  shouldResolvePrismaClient?: boolean
  shouldInstallMissingPackages?: boolean
  runtimePath?: string
}

// const MISSING_CUSTOM_OUTPUT_PATH_WARNING = `\
// ${yellow('Warning:')} You did not specify an output path for your \`generator\` in schema.prisma. \
// This behavior is deprecated and will no longer be supported in Prisma 7.0.0. To learn more \
// visit https://pris.ly/cli/output-path`

export class PrismaClientJsGenerator implements Generator {
  readonly name = BuiltInProvider.PrismaClientJs

  #shouldResolvePrismaClient: boolean
  #runtimePath?: string
  #cachedPrismaClientPath: string | undefined

  constructor({ shouldResolvePrismaClient = true, runtimePath }: PrismaClientJsGeneratorOptions = {}) {
    this.#shouldResolvePrismaClient = shouldResolvePrismaClient
    this.#runtimePath = runtimePath
  }

  async getManifest(config: GeneratorConfig): Promise<GeneratorManifest> {
    // TODO: warning disabled for now until we fixed issues around custom output paths - see ORM-976
    // if (!config.output) {
    //   console.warn(MISSING_CUSTOM_OUTPUT_PATH_WARNING)
    // }

    // Resolve the package even for custom output. The legacy generator copies
    // runtime and Wasm assets from it. Studio provides its own runtime path.
    const defaultOutput = this.#shouldResolvePrismaClient ? await this.#getPrismaClientPath(config) : '.prisma/client'

    return {
      defaultOutput:
        this.#shouldResolvePrismaClient && clientPackage === 'prisma-kb'
          ? path.join(defaultOutput, '../.prisma/client')
          : defaultOutput,
      prettyName: 'Prisma Client',
      version: clientVersion,
      requiresEngines: [],
      requiresEngineVersion: enginesVersion,
    }
  }

  async generate(options: GeneratorOptions): Promise<void> {
    const outputDir = parseEnvValue(options.generator.output!)

    await generateClient({
      datamodel: options.datamodel,
      schemaPath: options.schemaPath,
      binaryPaths: options.binaryPaths!,
      datasources: options.datasources,
      outputDir,
      copyRuntime: Boolean(options.generator.config.copyRuntime),
      copyRuntimeSourceMaps: Boolean(process.env.PRISMA_COPY_RUNTIME_SOURCEMAPS),
      runtimeSourcePath: await this.#getRuntimePath(options.generator),
      dmmf: options.dmmf,
      generator: options.generator,
      engineVersion: options.version,
      clientVersion,
      activeProvider: options.datasources[0]?.activeProvider,
      typedSql: options.typedSql,
      compilerBuild: parseCompilerBuildFromUnknown(options.generator.config.compilerBuild),
    })
  }

  async #getPrismaClientPath(config: GeneratorConfig): Promise<string> {
    if (this.#cachedPrismaClientPath) {
      return this.#cachedPrismaClientPath
    }

    this.#cachedPrismaClientPath = await resolvePrismaClient(path.dirname(config.sourceFilePath))
    return this.#cachedPrismaClientPath
  }

  async #getRuntimePath(config: GeneratorConfig): Promise<string> {
    if (this.#runtimePath) {
      return this.#runtimePath
    }

    this.#runtimePath = path.join(await this.#getPrismaClientPath(config), 'runtime')
    return this.#runtimePath
  }
}

function parseCompilerBuildFromUnknown(value: unknown): 'fast' | 'small' {
  if (value === undefined) {
    return 'fast'
  }
  if (value === 'small' || value === 'fast') {
    return value
  }
  throw new Error(`Invalid compiler build: ${JSON.stringify(value)}, expected one of: "fast", "small"`)
}
