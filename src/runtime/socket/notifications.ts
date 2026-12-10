import type { PGlite } from '@electric-sql/pglite'

import type { Backend } from './backend'

/**
 * Routes each notification to the clients that LISTEN on its channel. Returns
 * an unsubscribe function.
 *
 * PGlite has one session: a NOTIFY shows up in the notifying client's
 * `execProtocolRaw` response, not on the listener's socket. The backend strips
 * it there, and `onNotification` delivers it here once.
 */
export function routeNotifications(db: PGlite, backend: Backend): () => void {
  return db.onNotification((channel, payload) => backend.notify(channel, payload))
}
