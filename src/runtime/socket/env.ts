import { SOCKET_PROVIDERS } from './providers'
import type { PGliteSocketProvider } from './providers'

/**
 * Variables to set for the socket, by name. A string is the value as is. A
 * function receives the socket URL and returns the value.
 *
 * @example
 * ```ts
 * const env: PGliteSocketEnv = {
 *   DATABASE_URL: (url) => url,
 *   DATABASE_SSL: 'false',
 * }
 * ```
 */
export type PGliteSocketEnv = Record<string, string | ((url: string) => string)>

/** Which environment variables a socket sets to its connection URL. */
export interface PGliteSocketEnvOptions {
  /**
   * A string names one variable that receives the URL. A map gives each
   * variable a string, or a function of the URL. `false` sets nothing.
   * @default 'DATABASE_URL'
   */
  env?: string | false | PGliteSocketEnv
  /** Sets a host's database variables in place of `DATABASE_URL`. */
  provider?: PGliteSocketProvider
}

/** Returns the socket's variables: `DATABASE_URL` or the provider's, with `env` merged over them. */
export function resolveSocketEnv(
  { env, provider }: PGliteSocketEnvOptions,
  url: string,
): Record<string, string> {
  if (env === false) {
    return {}
  }

  const own: PGliteSocketEnv =
    typeof env === 'string' ? { [env]: url } : (env ?? (provider ? {} : { DATABASE_URL: url }))
  const merged: PGliteSocketEnv = { ...(provider ? SOCKET_PROVIDERS[provider] : {}), ...own }

  return Object.fromEntries(
    Object.entries(merged).map(([name, value]) => [
      name,
      typeof value === 'function' ? value(url) : value,
    ]),
  )
}
