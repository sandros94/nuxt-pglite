/**
 * Hosting providers whose database variables the socket can set.
 *
 * - `cloudflare`: Wrangler's local connection string for the `HYPERDRIVE` binding.
 * - `{ cloudflare: { hyperdrive: 'LibraryDb' } }`: the same for a named binding.
 * - `netlify`: `NETLIFY_DB_URL` and `NETLIFY_DB_DRIVER=server`.
 */
export type PGliteSocketProvider = 'cloudflare' | { cloudflare: { hyperdrive: string } } | 'netlify'

/** Only variables the provider uses. Explicit `env` entries replace these before evaluation. */
export function socketProviderEnv(
  provider: PGliteSocketProvider,
): Record<string, (url: string) => string> {
  if (provider === 'netlify') {
    return {
      NETLIFY_DB_URL: (url) => url,
      // `serverless` picks Neon's HTTP/WebSocket driver, which the socket cannot answer.
      NETLIFY_DB_DRIVER: () => 'server',
    }
  }

  const binding = provider === 'cloudflare' ? 'HYPERDRIVE' : provider.cloudflare.hyperdrive
  if (!binding.trim() || binding.includes('=') || binding.includes('\0')) {
    throw new TypeError('Use a nonempty Hyperdrive binding name without `=` or null bytes.')
  }
  return { [`CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_${binding}`]: hyperdriveUrl }
}

function hyperdriveUrl(url: string): string {
  const connection = new URL(url)
  // Miniflare uses the TCP host and port, ignoring the Unix socket directory in `?host=`.
  if (connection.searchParams.has('host')) {
    throw new TypeError('Hyperdrive requires TCP. Remove `socket.path` to use the local binding.')
  }
  // URL parsing removes `.` and `..` path segments.
  if (connection.pathname === '/') {
    throw new TypeError('Hyperdrive requires a nonempty database name other than `.` or `..`.')
  }

  // Wrangler requires a password even though the development socket doesn't authenticate.
  connection.password = 'local'
  return connection.href
}
