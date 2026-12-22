import { createHash } from 'node:crypto'
import { relative } from 'pathe'
import { convertPathToPattern } from 'tinyglobby'
import { addImports, addPlugin, addTemplate, addTypeTemplate, useLogger } from '@nuxt/kit'
import type { Resolver } from '@nuxt/kit'
import type { Nuxt } from '@nuxt/schema'

import { configId } from './config'
import type { ConfigFiles } from './config'
import type { ResolvedModuleOptions } from './options'
import type { PgDumpResolution } from './pg-dump'
import { corePathForTypes, withoutExtension } from './utils/imports'

const CONFIG_ID = '#pglite/app-config'
const WORKER_CONFIG_ID = '#pglite/worker-config'
const INSTANCE_ID = '#pglite/app-instance'

export async function setupApp(
  { app: options }: ResolvedModuleOptions,
  { app: configPath }: ConfigFiles,
  nuxt: Nuxt,
  resolver: Resolver,
  tools?: PgDumpResolution,
): Promise<void> {
  if (configPath && !options.enabled) {
    useLogger('nuxt-pglite').warn(
      `\`${relative(nuxt.options.rootDir, configPath)}\` is not used: \`pglite.app\` is disabled.`,
    )
  }

  // Declared even while disabled, so the module's own sources type-check.
  const configModule = corePathForTypes(resolver, './runtime/app/config')
  addTypeTemplate(
    {
      filename: 'types/nuxt-pglite-app.d.ts',
      getContents: () =>
        [
          // No import statements: inside an ambient module declaration they may not name a path, but `import()` types may.
          `declare module '${CONFIG_ID}' {`,
          `  export const browserTools: { project: string; worker: boolean; loadDump?: import('${corePathForTypes(resolver, './runtime/devtools/commands')}').LoadDump } | undefined`,
          configPath && options.enabled
            ? `  const config: import('${configModule}').ResolvedPGliteAppConfigOf<typeof import('${withoutExtension(configPath)}').default>`
            : `  const config: import('${configModule}').ResolvedPGliteAppConfig`,
          `  export default config`,
          `}`,
          `declare module '${WORKER_CONFIG_ID}' {`,
          `  const config: { extensions?: import('@electric-sql/pglite').Extensions }`,
          `  export default config`,
          `}`,
          `declare module '${INSTANCE_ID}' {`,
          `  export function createInstance(dataDir?: string, loadDataDir?: Blob): Promise<import('${configModule}').PGliteAppInstanceFor<typeof import('${CONFIG_ID}').default>>`,
          `}`,
          // Types the instance as a `PGlite` in the tab, in the app's hooks too.
          ...(options.worker
            ? []
            : [
                `declare namespace NuxtPGlite {`,
                `  interface App {`,
                `    worker: false`,
                `  }`,
                `}`,
              ]),
        ].join('\n'),
    },
    { nuxt: true, nitro: false, node: false },
  )
  if (!options.enabled) {
    return
  }
  // Wired for Vite only. Under webpack, PGlite's filesystem bundle comes out resized and fails at startup.
  if (nuxt.options.builder !== '@nuxt/vite-builder') {
    throw new Error(
      `[nuxt-pglite] \`pglite.app\` needs the Vite builder; got \`${typeof nuxt.options.builder === 'string' ? nuxt.options.builder : 'a custom builder'}\`. Disable \`pglite.app\` or switch builder.`,
    )
  }

  // The worker is an ES module, and PGlite must not be pre-bundled: its wasm and the worker entry are resolved relative to the package.
  nuxt.options.vite.optimizeDeps ||= { include: [], exclude: [] }
  nuxt.options.vite.optimizeDeps.exclude ||= []
  nuxt.options.vite.optimizeDeps.exclude.push('@electric-sql/pglite')
  if (tools && 'entry' in tools)
    nuxt.options.vite.optimizeDeps.exclude.push('@electric-sql/pglite-tools')
  nuxt.options.vite.worker ||= {}
  nuxt.options.vite.worker.format = 'es'

  // Vite's scanner reaches the config file neither through the generated module the app imports it from, nor through the worker. As an entry of its own, the packages the file imports are pre-bundled before the first page loads.
  if (configPath) {
    const { entries = [] } = nuxt.options.vite.optimizeDeps
    nuxt.options.vite.optimizeDeps.entries = [...[entries].flat(), convertPathToPattern(configPath)]
  }

  // A full file path: whichever bundler builds a generated module resolves its imports, and not every bundler resolves a bare directory.
  const corePath = await resolver.resolvePath('./runtime/core/config')
  const { dev } = nuxt.options
  const project = createHash('sha256').update(nuxt.options.rootDir).digest('hex')
  const loadDump =
    tools && 'entry' in tools
      ? `async () => (await import('@electric-sql/pglite-tools/pg_dump')).pgDump`
      : 'undefined'

  // Extensions cannot be posted to the worker, so the worker loads its own part of the config.
  const template = addTemplate({
    filename: 'pglite/app-config.mjs',
    write: true,
    getContents: () =>
      [
        `import { resolvePGliteConfig } from ${JSON.stringify(corePath)}`,
        configPath
          ? `import userConfig from ${JSON.stringify(configId(configPath, 'app'))}`
          : `const userConfig = undefined`,
        `const config = resolvePGliteConfig(userConfig, ${JSON.stringify({ options: options.options, dev })})`,
        tools && dev
          ? `export const browserTools = config.fs || config.pgDataProxyFs ? undefined : { project: ${JSON.stringify(project)}, worker: ${String(options.worker)}, loadDump: ${loadDump} }`
          : 'export const browserTools = undefined',
        'export default config',
      ].join('\n'),
  })
  const workerTemplate = addTemplate({
    filename: 'pglite/worker-config.mjs',
    write: true,
    getContents: () =>
      [
        `import { resolvePGliteConfig } from ${JSON.stringify(corePath)}`,
        configPath
          ? `import userConfig from ${JSON.stringify(configId(configPath, 'worker'))}`
          : `const userConfig = undefined`,
        `export default resolvePGliteConfig(userConfig, ${JSON.stringify({ dev })})`,
      ].join('\n'),
  })
  // Bundler aliases only: through `nuxt.options.alias`, TypeScript would map the specifiers to the untyped templates and lose the declarations above. A map unless the app wrote a list: when one alias config is a list, Vite merges every alias, Nuxt's included, into a list, and a tool that merges a map over that list drops it.
  nuxt.options.vite.resolve ||= {}
  // One of the two files: a build must not hold the worker it does not start.
  const instance = resolver.resolve(
    options.worker ? './runtime/app/worker-instance' : './runtime/app/main-thread-instance',
  )
  const { alias } = nuxt.options.vite.resolve
  nuxt.options.vite.resolve.alias = isAliasList(alias)
    ? [
        ...alias,
        { find: CONFIG_ID, replacement: template.dst },
        { find: WORKER_CONFIG_ID, replacement: workerTemplate.dst },
        { find: INSTANCE_ID, replacement: instance },
      ]
    : {
        ...alias,
        [CONFIG_ID]: template.dst,
        [WORKER_CONFIG_ID]: workerTemplate.dst,
        [INSTANCE_ID]: instance,
      }

  addImports(
    ['usePGlite', 'useLiveQuery', 'useLiveIncrementalQuery'].map((name) => ({
      name,
      from: resolver.resolve('./runtime/app'),
    })),
  )

  if (options.eager) {
    addPlugin({ mode: 'client', src: resolver.resolve('./runtime/app/plugins/eager.client') })
  }
}

/** `Array.isArray()` alone does not narrow a readonly list out of the map. */
function isAliasList(alias: unknown): alias is readonly unknown[] {
  return Array.isArray(alias)
}
