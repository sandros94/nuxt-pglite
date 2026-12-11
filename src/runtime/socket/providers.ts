/**
 * Hosting providers whose database variables the socket can set.
 *
 * - `netlify`: `NETLIFY_DB_URL` and `NETLIFY_DB_DRIVER=server`.
 */
export type PGliteSocketProvider = 'netlify'

/** Only variables the provider itself sets, so code never relies on one it does not. */
export const SOCKET_PROVIDERS: Record<
  PGliteSocketProvider,
  Record<string, (url: string) => string>
> = {
  netlify: {
    NETLIFY_DB_URL: (url) => url,
    /**
     * Read by `getDatabase()` from `@netlify/database`. `serverless` picks
     * Neon's HTTP/WebSocket driver, which the socket cannot answer. `server`
     * picks `pg` over the wire protocol.
     */
    NETLIFY_DB_DRIVER: () => 'server',
  },
}
