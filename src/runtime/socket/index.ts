/**
 * `nuxt-pglite/socket`: serves a PGlite instance over the Postgres wire
 * protocol, for drivers and tools such as `pg` or `psql`. Node.js only.
 */

export { createPGliteSocketServer } from './server'
export type { PGliteSocketServer, PGliteSocketServerOptions } from './server'
export { ProtocolError } from './protocol'
export type { PGliteSocketEnv, PGliteSocketEnvOptions } from './env'
export type { PGliteSocketProvider } from './providers'
