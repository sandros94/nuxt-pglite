import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, relative, resolve } from 'pathe'
import {
  addBuildPlugin,
  addImports,
  addServerImports,
  addTypeTemplate,
  findPath,
  getLayerDirectories,
  useLogger,
} from '@nuxt/kit'
import type { Resolver } from '@nuxt/kit'
import type { Nuxt } from '@nuxt/schema'
import { createUnplugin } from 'unplugin'

import { isConfigTarget, transformConfig } from './runtime/config/targets'
import type { ConfigTarget } from './runtime/config/targets'
import type { PGliteEnv } from './runtime/core/config'
import { withoutExtension } from './utils/imports'

const CONFIG_NAME = 'pglite.config'

const TARGET_ID = /^(?:\/@fs)?(?<file>[^?]+)\?pglite-config=(?<target>\w+)&lang\.\w+$/

/**
 * Keeps the file's own path, so relative imports and `import.meta.url` still
 * resolve. Ends with `&lang.<ext>` because a server build can pick the files it
 * strips TypeScript from by the id's ending.
 */
export function configId(file: string, target: ConfigTarget): string {
  return `${file}?pglite-config=${target}&lang.${file.split('.').pop()}`
}

export interface ConfigFiles {
  server?: string
  app?: string
}

/**
 * Finds the config files and registers their loader and helpers.
 *
 * @throws {Error} When a file cannot be read key by key, or holds a key it
 * does not take.
 */
export async function setupConfig(
  userOptions: Partial<Record<'server' | 'app' | 'client', unknown>>,
  nuxt: Nuxt,
  resolver: Resolver,
): Promise<ConfigFiles> {
  const { rootDir } = nuxt.options
  const logger = useLogger('nuxt-pglite')

  // The project's own directories, since the app may set `srcDir` and `serverDir`.
  const [dirs] = getLayerDirectories(nuxt)
  const appDir = dirs?.app ?? nuxt.options.srcDir
  const serverDir = dirs?.server ?? nuxt.options.serverDir
  const [server, app] = await Promise.all(
    [serverDir, appDir].map(async (dir) => (await findPath(join(dir, CONFIG_NAME))) ?? undefined),
  )
  const files: ConfigFiles = { server, app }

  const homes = `\`${displayPath(rootDir, join(serverDir, CONFIG_NAME))}.ts\` for the server instance and \`${displayPath(rootDir, join(appDir, CONFIG_NAME))}.ts\` for the in-browser one`
  const former = await findPath(join(rootDir, CONFIG_NAME))
  if (former && former !== server && former !== app) {
    logger.warn(`\`${displayPath(rootDir, former)}\` is not read: the config files are ${homes}.`)
  }
  for (const side of ['server', 'app', 'client'] as const) {
    if (hasConfigPath(userOptions[side])) {
      logger.warn(`\`pglite.${side}.config\` is not read: the config files are ${homes}.`)
    }
  }

  // Checked now, so a file the build would refuse fails `nuxt prepare` too.
  if (server) {
    transformConfig(readFileSync(server, 'utf8'), server, 'server')
  }
  if (app) {
    const code = readFileSync(app, 'utf8')
    transformConfig(code, app, 'app')
    transformConfig(code, app, 'worker')
  }

  // The type of `runtimeConfig` in the hooks: the app's own, in both type programs.
  addTypeTemplate(
    {
      filename: 'types/nuxt-pglite-config.d.ts',
      getContents: () =>
        [
          `import type { RuntimeConfig as NuxtRuntimeConfig } from 'nuxt/schema'`,
          `declare global {`,
          `  namespace NuxtPGlite {`,
          `    interface RuntimeConfig extends NuxtRuntimeConfig {}`,
          `  }`,
          `}`,
          `export {}`,
        ].join('\n'),
    },
    { nuxt: true, nitro: true },
  )
  addServerImports([
    {
      name: 'definePGliteServerConfig',
      from: await resolver.resolvePath('./runtime/server/config'),
    },
  ])
  addImports([
    { name: 'definePGliteAppConfig', from: await resolver.resolvePath('./runtime/app/config') },
  ])

  if (!server && !app) {
    return files
  }

  const env = { dev: nuxt.options.dev }
  // Outside tests only, like Nuxt's own import protection.
  const refused =
    server && !nuxt.options.test
      ? {
          file: server,
          reason: `\`${displayPath(rootDir, server)}\` cannot be imported in the Vue part of your app: it holds the hooks of the server instance. Move what both sides use to a file of its own, and import that file from both.`,
        }
      : undefined
  const appBuild = { ...env, files: { app, worker: app }, refused }
  addBuildPlugin({
    vite: () => configPlugin.vite(appBuild),
    webpack: () => configPlugin.webpack(appBuild),
    rspack: () => configPlugin.rspack(appBuild),
  })
  // Vite builds workers with a plugin list of their own.
  nuxt.options.vite.worker ||= {}
  const workerPlugins = nuxt.options.vite.worker.plugins
  nuxt.options.vite.worker.plugins = () => [
    configPlugin.vite(appBuild),
    ...(workerPlugins?.() ?? []),
  ]
  // Nuxt Kit adds bundler plugins to the app's builds only.
  nuxt.hook('nitro:config', (nitroConfig) => {
    nitroConfig.rollupConfig ||= {}
    const { plugins } = nitroConfig.rollupConfig
    nitroConfig.rollupConfig.plugins = [
      configPlugin.rollup({ ...env, files: { server } }),
      ...(Array.isArray(plugins) ? plugins : plugins ? [plugins] : []),
    ]
  })

  return files
}

/**
 * Restarts Nuxt when a config file appears or disappears. Also restarts it when
 * the server's file changes while `restartOnServerChange` is set. The caller
 * sets it for something that holds an instance for the whole run, which no
 * bundler rebuilds.
 */
export function watchConfigFiles(
  nuxt: Nuxt,
  files: ConfigFiles,
  { restartOnServerChange }: { restartOnServerChange: boolean },
): void {
  const [dirs] = getLayerDirectories(nuxt)
  const candidates = new Set(
    [dirs?.server ?? nuxt.options.serverDir, dirs?.app ?? nuxt.options.srcDir].map((dir) =>
      join(dir, CONFIG_NAME),
    ),
  )

  nuxt.hook('builder:watch', async (event, changed) => {
    const path = resolve(nuxt.options.srcDir, changed)

    if (event === 'add' || event === 'unlink') {
      if (candidates.has(withoutExtension(path))) {
        await nuxt.callHook('restart')
      }

      return
    }

    if (event !== 'change' || path !== files.server || !restartOnServerChange) {
      return
    }

    try {
      transformConfig(await readFile(path, 'utf8'), path, 'server')
    } catch {
      // Invalid or mid-edit: the bundler reports it, and a restart would fail.
      return
    }

    await nuxt.callHook('restart')
  })
}

// #region internal

function parseConfigId(id: string): { file: string; target: ConfigTarget } | undefined {
  const { file, target } = TARGET_ID.exec(id)?.groups ?? {}

  return file && isConfigTarget(target) ? { file, target } : undefined
}

interface ConfigPluginOptions extends PGliteEnv {
  /** The file each target loads. The loader reads no other file, whatever path an id names. */
  files: Partial<Record<ConfigTarget, string>>
  /** A file the build may not load as it is, with the error to throw when it does. */
  refused?: { file: string; reason: string }
}

/** Loads the ids {@link configId} builds, leaving out the override `env` does not select. */
const configPlugin = createUnplugin(({ files, refused, ...env }: ConfigPluginOptions) => {
  // A bundler may add a query to the path of a file it loads as it is.
  const isRefused = (id: string): boolean => id.split('?', 1)[0] === refused?.file
  let viteRoot: string | undefined

  /**
   * Vite names a file inside its root by the path from that root, and a file
   * outside it under `/@fs`, which `parseConfigId()` leaves out.
   */
  const findConfig = (id: string): { file: string; target: ConfigTarget } | undefined => {
    const parsed = parseConfigId(id)
    const file = parsed && files[parsed.target]
    if (!parsed || file === undefined) {
      return undefined
    }

    const isNamed =
      parsed.file === file || (viteRoot !== undefined && join(viteRoot, parsed.file) === file)

    return isNamed ? { file, target: parsed.target } : undefined
  }

  return {
    name: 'nuxt-pglite:config',
    enforce: 'pre',
    vite: {
      configResolved(config) {
        viteRoot = config.root
      },
    },
    resolveId(id) {
      const config = findConfig(id)

      return config && configId(config.file, config.target)
    },
    loadInclude: (id) => findConfig(id) !== undefined || isRefused(id),
    async load(id) {
      const config = findConfig(id)
      if (!config) {
        if (refused && isRefused(id)) {
          throw new Error(refused.reason)
        }

        return undefined
      }

      this.addWatchFile(config.file)
      const { code, map } = transformConfig(
        await readFile(config.file, 'utf8'),
        config.file,
        config.target,
        env,
      )

      return { code, map }
    },
  }
})

function hasConfigPath(sideOptions: unknown): boolean {
  return typeof sideOptions === 'object' && sideOptions !== null && 'config' in sideOptions
}

function displayPath(rootDir: string, path: string): string {
  const fromRoot = relative(rootDir, path)

  return fromRoot.startsWith('..') ? path : fromRoot
}
