import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { NUXT_DEVTOOLS_GROUP_ID, onDevtoolsReady } from '@nuxt/devtools-kit'
import {
  addDevServerHandler,
  addPlugin,
  addServerHandler,
  directoryToURL,
  tryResolveModule,
  useLogger,
  useTerminal,
} from '@nuxt/kit'
import type { Resolver } from '@nuxt/kit'
import type { Nuxt, RequestEvent } from '@nuxt/schema'
import { normalize } from 'pathe'

import {
  describeActions,
  describeInstance,
  errorMessage,
  runAction,
  runQuery,
} from './runtime/core/actions'
import type {
  PGliteActionInfo,
  PGliteActionOutcome,
  PGliteInstanceInfo,
  PGliteQueryOutcome,
} from './runtime/core/actions'
import { RESET_ACTION } from './server'
import { createDatabaseEndpoint } from './runtime/devtools/transfer'
import type { RunningSocket, ServerSetup } from './server'
import type { ResolvedModuleOptions } from './options'
import type { ModuleSocketOptions, PGliteSocketAction, PGliteSocketActionContext } from './types'

export const PAGE_ROUTE = '/__nuxt-pglite'
/** Not under {@link PAGE_ROUTE}: dev server handlers match by prefix and would shadow it. */
export const SERVER_ROUTE = '/__pglite/server'
/** Must match `NAMESPACE` in `runtime/devtools/page.html`, which also calls the functions by their names. */
export const RPC_NAMESPACE = 'nuxt-pglite'
/** The specifier the page imports the DevTools client by. Must match the import map of `runtime/devtools/page.html`. */
const KIT_CLIENT = '@vitejs/devtools-kit/client'

/** Where the server instance lives: `socket` in this process, `nitro` behind `usePGlite()`. */
type ServerTarget = 'socket' | 'nitro'

export interface DevtoolsState {
  server: {
    enabled: boolean
    eager: boolean
    target?: ServerTarget
    /** The socket's instance. With the `nitro` target the page asks for it with `getNitroInstance()`. */
    instance?: PGliteInstanceInfo
    refusal?: string
  }
  app: { enabled: boolean; eager: boolean }
  socket?: {
    url: string
    connections: number
    env: Record<string, string>
    actions: PGliteActionInfo[]
  }
}

/** Only enable saved selections when this app can also offer the recovery controls. */
export async function resolveDockClient(nuxt: Nuxt) {
  return nuxt.options.dev && isDevtoolsEnabled(nuxt)
    ? resolveKitClient(nuxt.options.modulesDir)
    : undefined
}

/** Sets up the action runner, the terminal picker and the DevTools dock. Call in `nuxt dev` only. */
export async function setupDev(
  options: ResolvedModuleOptions,
  nuxt: Nuxt,
  resolver: Resolver,
  server: ServerSetup,
  kitClientPath: string | undefined,
) {
  const { socket, devSecret } = server
  const target: ServerTarget | undefined = socket
    ? 'socket'
    : options.server.enabled
      ? 'nitro'
      : undefined
  const route = nuxt.options.app.baseURL.replace(/\/+$/, '') + SERVER_ROUTE

  const socketActions = collectSocketActions(socket, options.socket)
  const database = createDatabaseEndpoint(server.maxTransferBytes)
  const runner = createRunner({ nuxt, socket, target, route, devSecret, socketActions, database })

  nuxt.hook('modules:done', async () => {
    if (socket) {
      await nuxt.callHook('pglite:devtools:actions', socketActions)
      // Fails the startup on ambiguous ids rather than the first run.
      describeActions(socketActions, 'socket')
    }

    // Nitro's server actions are known only once Nitro answers, so the `nitro` target always counts as having actions.
    const hasActions = socketActions.length > 0 || target === 'nitro'
    if (runner.terminal.interactive && hasActions) {
      nuxt.hook('pglite:devtools:prompt', () => runner.prompt())
    }
  })

  // The Nuxt process reaches the instance in Nitro through this handler, for the DevTools dock and the terminal picker.
  if (target === 'nitro') {
    addServerHandler({
      route: SERVER_ROUTE,
      handler: { nuxt: resolver.resolve('./runtime/server/handlers/devtools') },
      env: 'dev',
    })
  }

  if (!kitClientPath) {
    return
  }

  if (socket?.database) {
    addDevServerHandler({
      route: SERVER_ROUTE,
      handler: { nuxt: ({ req }: RequestEvent) => database.transfer(req) },
    })
  }

  // The page is not part of the app's bundle, so Vite serves it the client from that path.
  const { baseURL, buildAssetsDir } = nuxt.options.app
  const kitClient = [baseURL, buildAssetsDir, '@fs', normalize(kitClientPath)]
    .join('/')
    .replace(/\/{2,}/g, '/')

  let page: Promise<string> | undefined
  addDevServerHandler({
    route: PAGE_ROUTE,
    handler: {
      nuxt: async () => {
        page ??= readFile(resolver.resolve('./runtime/devtools/page.html'), 'utf8').then((html) =>
          html.replace('%kit-client%', () => JSON.stringify(kitClient).slice(1, -1)),
        )

        return new Response(await page, {
          headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
        })
      },
    },
  })

  if (options.app.enabled) {
    addPlugin({ mode: 'client', src: resolver.resolve('./runtime/app/plugins/devtools.client') })
  }

  // DevTools answers only the browsers it trusts, so the functions check nothing themselves.
  onDevtoolsReady((devtools) => {
    const { rpc } = devtools.scope(RPC_NAMESPACE)

    rpc.register({
      name: 'get-state',
      type: 'query',
      handler: () => ({
        ...devtoolsState({ options, target, socket, socketActions }),
        tools: server.tools && 'error' in server.tools ? server.tools : undefined,
        transferRoute: route,
      }),
    })
    // Describes the server instance that lives in Nitro. Rejects when Nitro does not answer.
    rpc.register({
      name: 'get-nitro-instance',
      type: 'query',
      handler: () => runner.describeNitro(),
    })
    rpc.register({
      name: 'run-action',
      type: 'action',
      handler: async (
        side: 'server' | 'socket',
        id: string,
        revision?: string,
      ): Promise<PGliteActionOutcome> => {
        const actions = await runner.list()
        const action = actions.find((candidate) => candidate.side === side && candidate.id === id)
        return action
          ? runner.run(action, revision)
          : { ok: false, error: `No ${side} action with the id "${id}" here.` }
      },
    })
    rpc.register({
      name: 'query',
      type: 'action',
      handler: (query: string, revision?: string) => runner.query(query, revision),
    })

    rpc.register({
      name: 'database',
      type: 'action',
      handler: (input: unknown) =>
        target === 'nitro'
          ? runner.nitroDatabase(input)
          : database.command(socket?.database, input),
    })

    devtools.docks.register({
      id: 'nuxt-pglite',
      type: 'iframe',
      title: 'PGlite',
      icon: 'simple-icons:postgresql',
      // The dev server serves it above the app's base URL.
      url: PAGE_ROUTE,
      groupId: NUXT_DEVTOOLS_GROUP_ID,
      category: 'modules',
    })
  }, nuxt)
}

type SocketView = Pick<RunningSocket, 'config' | 'dataDir' | 'env' | 'failure' | 'reset'> & {
  server: Pick<RunningSocket['server'], 'url' | 'connections'>
}

/** Returns the built-in reset followed by the `nuxt.config` socket actions, or none without a socket. */
export function collectSocketActions(
  socket: Pick<SocketView, 'dataDir' | 'reset'> | undefined,
  options: boolean | ModuleSocketOptions,
): PGliteSocketAction[] {
  if (!socket) {
    return []
  }
  const reset: PGliteSocketAction = {
    ...RESET_ACTION,
    description:
      "Closes the socket's instance, deletes its data directory and creates it again, running init. Socket only: an instance created by usePGlite() in Nitro is not affected.",
    run: async () => {
      await socket.reset()
      return socket.dataDir ? `Recreated ${socket.dataDir}` : 'Recreated'
    },
  }
  return [reset, ...(typeof options === 'object' ? (options.devtoolsActions ?? []) : [])]
}

interface StateSources {
  options: Pick<ResolvedModuleOptions, 'server' | 'app'>
  target: ServerTarget | undefined
  socket: SocketView | undefined
  socketActions: readonly PGliteSocketAction[]
}

export function devtoolsState({
  options,
  target,
  socket,
  socketActions,
}: StateSources): DevtoolsState {
  return {
    server: {
      enabled: options.server.enabled,
      eager: options.server.eager,
      target,
      instance: socket && describeInstance(socket.config, 'server'),
      refusal: socket?.failure?.message,
    },
    app: { enabled: options.app.enabled, eager: options.app.eager },
    socket: socket && {
      url: socket.server.url,
      connections: socket.server.connections,
      env: socket.env,
      actions: describeActions(socketActions, 'socket'),
    },
  }
}

/** Finds the client of the DevTools the app runs, so the page and DevTools speak one version. `undefined` without DevTools, or with one that has no such client. */
export async function resolveKitClient(modulesDir: string[]): Promise<string | undefined> {
  // TODO: revisit based on upstream
  const devtools = await tryResolveModule('@nuxt/devtools', modulesDir.map(directoryToURL))

  return devtools && tryResolveModule(KIT_CLIENT, pathToFileURL(devtools))
}

/** Mirrors Nuxt's own rule. `hasNuxtModule()` cannot tell: Nuxt installs DevTools after user modules. */
function isDevtoolsEnabled(nuxt: Nuxt) {
  const { builder, devtools } = nuxt.options
  if (builder !== '@nuxt/vite-builder') {
    return false
  }
  if (typeof devtools === 'boolean') {
    return devtools
  }
  // Typed as set, but unset unless configured, which Nuxt reads as enabled.
  return devtools.enabled ?? true
}

interface RunnerOptions {
  nuxt: Nuxt
  socket: ServerSetup['socket']
  target: ServerTarget | undefined
  route: string
  devSecret: string | undefined
  socketActions: PGliteSocketAction[]
  database: ReturnType<typeof createDatabaseEndpoint>
}

/** Runs SQL and actions in this process, or over HTTP when the server instance lives in Nitro. */
function createRunner({
  nuxt,
  socket,
  target,
  route,
  devSecret,
  socketActions,
  database,
}: RunnerOptions) {
  const logger = useLogger('nuxt-pglite')
  const terminal = useTerminal()

  let origin: string | undefined
  nuxt.hook('listen', (_server, listener: { url?: string }) => {
    origin = listener.url
  })

  // Unset until DevTools is ready, and for the whole run in an app that does not install DevTools.
  let terminals: PGliteSocketActionContext['terminals']
  onDevtoolsReady((devtools) => {
    terminals = devtools.terminals
  }, nuxt)

  async function nitro<T>(
    body?:
      | { action: string; revision?: string }
      | { query: string; revision?: string }
      | { database: unknown },
  ): Promise<T> {
    if (!origin) {
      throw new Error('The dev server is not listening yet.')
    }
    const response = await fetch(new URL(route, origin), {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', 'authorization': `Bearer ${devSecret}` },
      body: body && JSON.stringify(body),
    })
    if (!response.ok) {
      throw new Error(`${route} answered ${response.status}.`)
    }
    const data: T = await response.json()
    return data
  }

  const describeNitro = () => nitro<PGliteInstanceInfo>()

  async function execute(
    { side, id }: PGliteActionInfo,
    revision?: string,
  ): Promise<PGliteActionOutcome> {
    if (side === 'socket') {
      return socket
        ? runAction(socketActions, 'socket', id, (): PGliteSocketActionContext => ({
            socketUrl: socket.server.url,
            env: { ...socket.env },
            dataDir: socket.dataDir,
            terminals,
            terminal,
            logger,
          }))
        : { ok: false, error: 'The development socket is not running.' }
    }
    if (socket) {
      return runAction(socket.config.devtoolsActions, 'server', id, () => ({ pg: socket.use() }))
    }
    if (target === 'nitro') {
      return nitro<PGliteActionOutcome>({ action: id, revision }).catch((error: unknown) => ({
        ok: false,
        error: errorMessage(error),
      }))
    }
    return { ok: false, error: 'The server side is disabled.' }
  }

  async function run(action: PGliteActionInfo, revision?: string): Promise<PGliteActionOutcome> {
    const task = terminal.startTask(`Running ${action.label}…`)
    const reset = action.side === 'socket' && action.id === RESET_ACTION.id
    const outcome = socket?.database
      ? await database.selected(revision, () => execute(action), reset ? 'reset' : undefined)
      : await execute(action, revision)
    if (outcome.ok) {
      task.stop(`${action.label}: ${summarize(outcome.result)}`)
    } else {
      task.stop(`${action.label} failed: ${outcome.error}`, 'failure')
    }
    return outcome
  }

  async function list(): Promise<PGliteActionInfo[]> {
    let serverActions: PGliteActionInfo[] = []
    if (socket) {
      serverActions = describeActions(socket.config.devtoolsActions, 'server')
    } else if (target === 'nitro') {
      serverActions = await describeNitro().then(
        (info) => info.actions,
        (error: unknown) => {
          logger.warn(`Could not list the server actions: ${errorMessage(error)}`)
          return []
        },
      )
    }
    return [...serverActions, ...describeActions(socketActions, 'socket')]
  }

  return {
    terminal,
    run,
    list,
    describeNitro,
    nitroDatabase: (input: unknown) => nitro({ database: input }),

    query(query: string, revision?: string): Promise<PGliteQueryOutcome> {
      if (socket) {
        const executeQuery = () => runQuery(() => socket.use(), query)
        return socket.database ? database.selected(revision, executeQuery) : executeQuery()
      }
      if (target === 'nitro') {
        return nitro<PGliteQueryOutcome>({ query, revision }).catch((error: unknown) => ({
          ok: false,
          error: errorMessage(error),
        }))
      }
      return Promise.resolve({ ok: false, error: 'The server side is disabled.' })
    },

    async prompt() {
      const actions = await list()
      if (actions.length === 0) {
        terminal.notify({ message: 'There are no PGlite actions to run.' })
        return
      }
      const selection =
        target === 'nitro'
          ? await nitro<{ revision?: string }>({ database: { type: 'list' } })
          : await database.command(socket?.database, { type: 'list' })
      const revision = 'revision' in selection ? selection.revision : undefined
      const picked: unknown = await terminal.prompt('Run a PGlite action', {
        type: 'select',
        cancel: 'null',
        options: actions.map((action, index) => ({
          label: `${action.label} (${action.side})`,
          value: String(index),
          hint: action.description,
        })),
      })
      const action = typeof picked === 'string' ? actions[Number(picked)] : undefined
      if (action) {
        await run(action, revision)
      }
    },
  }
}

function summarize(result: unknown) {
  if (result === null) {
    return 'done'
  }
  const text = typeof result === 'string' ? result : JSON.stringify(result)
  return text.length > 120 ? `${text.slice(0, 119)}…` : text
}
