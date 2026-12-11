import { SERIALIZABLE_OPTIONS, SERIALIZABLE_WORKER_OPTIONS } from '../core/config'
import { pruneConfig } from './prune'
import type { PruneOptions, Pruned } from './prune'

type Helpers = Pick<PruneOptions, 'helpers' | 'formerNames' | 'misplaced'>

/** The server's file also takes the helper of `nuxt-pglite/core`: the file can then serve code outside Nuxt. */
const SERVER_HELPERS: Helpers = {
  helpers: [
    { name: 'definePGliteServerConfig' },
    { name: 'definePGliteConfig', sources: ['nuxt-pglite/core', '#pglite/core'] },
  ],
  misplaced: [
    {
      names: ['definePGliteAppConfig', 'definePGliteClientConfig'],
      holds: "the in-browser instance's config",
      home: '`pglite.config.ts` in the app directory',
    },
  ],
}
const APP_HELPERS: Helpers = {
  helpers: [{ name: 'definePGliteAppConfig' }],
  formerNames: ['definePGliteClientConfig'],
  misplaced: [
    {
      names: ['definePGliteServerConfig', 'definePGliteConfig'],
      holds: "the server instance's config",
      home: '`pglite.config.ts` in the server directory',
    },
  ],
}

/** The side of the app a config file belongs to, as `nuxt.config` names it under `pglite`. */
type ConfigSide = 'server' | 'app'

const PLAIN_VALUES: Record<ConfigSide, readonly string[]> = {
  server: SERIALIZABLE_OPTIONS,
  app: SERIALIZABLE_WORKER_OPTIONS,
}

const TARGETS: Record<
  ConfigTarget,
  Helpers & Pick<PruneOptions, 'keep' | 'keysOnly'> & { side: ConfigSide }
> = {
  server: { side: 'server', ...SERVER_HELPERS },
  /**
   * Postgres extensions load in the worker only, and the worker reads nothing
   * else: the rest reaches it as options the main thread posts.
   */
  app: { side: 'app', ...APP_HELPERS, keep: (key) => key !== 'extensions' },
  worker: {
    side: 'app',
    ...APP_HELPERS,
    keep: (key) => key === 'extensions',
    // Written for the main thread: what it runs at load may need the page.
    keysOnly: true,
  },
}

/** Picks the override a file keeps: `$development` when `dev` is set, else `$production`. */
export interface ConfigEnv {
  dev: boolean
}

export const CONFIG_TARGETS = ['server', 'app', 'worker'] as const
/**
 * What reads a config file: `server` for the server instance, `app` for the
 * browser's main thread and `worker` for its Web Worker. The last two read
 * the app's file.
 */
export type ConfigTarget = (typeof CONFIG_TARGETS)[number]

/**
 * Returns a config file as one target loads it: without the keys the target
 * does not read, without the override `env` does not select, and without the
 * imports and functions only those used. A build also leaves out
 * `devtoolsActions`, which run from `nuxt dev` alone. Without `env`, both
 * overrides stay, and `resolvePGliteConfig()` picks one at runtime.
 *
 * @throws {Error} When the default export cannot be read key by key, or on a
 * key the file does not take.
 */
export function transformConfig(
  code: string,
  filename: string,
  target: ConfigTarget,
  env?: ConfigEnv,
): Pruned {
  const { side, keep = () => true, ...options } = TARGETS[target]
  const isBuild = env?.dev === false

  const refuse = (key: string) => {
    if (key === '$test') {
      return '`$test` is not an override of this file: pass what only tests need to `createTestDatabase()`, or branch on `import.meta.test` inside `init`.'
    }
    if (side === 'app' && key === 'clientExtensions') {
      return '`clientExtensions` is now `mainThreadExtensions`: rename it.'
    }
    if (PLAIN_VALUES[side].includes(key)) {
      return `\`${key}\` is a plain value, which this file does not take: in a Nuxt app set \`pglite.${side}.options.${key}\` in \`nuxt.config\`, elsewhere pass it in \`options\` where the instance is created.`
    }

    return undefined
  }

  return pruneConfig(code, filename, {
    ...options,
    keep: (key) => keep(key) && !(isBuild && key === 'devtoolsActions'),
    refuse,
    // Matches the choice `resolvePGliteConfig()` makes at runtime.
    override: env && (env.dev ? '$development' : '$production'),
  })
}

export function isConfigTarget(value: unknown): value is ConfigTarget {
  return CONFIG_TARGETS.some((target) => target === value)
}
