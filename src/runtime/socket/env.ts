import { SOCKET_PROVIDERS } from './providers'
import type { SocketProvider } from './providers'

/**
 * Variables to set for the socket, by name. A string is the value as is. A
 * function receives the socket URL and returns the value.
 *
 * @example
 * ```ts
 * const env: SocketEnv = {
 *   DATABASE_URL: (url) => url,
 *   DATABASE_SSL: 'false',
 * }
 * ```
 */
export type SocketEnv = Record<string, string | ((url: string) => string)>

/** See `env` and `provider` in the module's socket options. */
export interface SocketEnvOptions {
  env?: string | false | SocketEnv
  provider?: SocketProvider
}

/** Returns the socket's variables: `DATABASE_URL` or the provider's, with `env` merged over them. */
export function resolveSocketEnv(
  { env, provider }: SocketEnvOptions,
  url: string,
): Record<string, string> {
  if (env === false) {
    return {}
  }

  const own: SocketEnv =
    typeof env === 'string' ? { [env]: url } : (env ?? (provider ? {} : { DATABASE_URL: url }))
  const merged: SocketEnv = { ...(provider ? SOCKET_PROVIDERS[provider] : {}), ...own }

  return Object.fromEntries(
    Object.entries(merged).map(([name, value]) => [
      name,
      typeof value === 'function' ? value(url) : value,
    ]),
  )
}
