/// <reference types="@cloudflare/workers-types" />

/**
 * Keep in sync with `wrangler.jsonc`. At the root, not in `server/`: the app
 * project checks the server routes too, for the typed `useFetch`.
 */
declare namespace Cloudflare {
  interface Env {
    HYPERDRIVE: Hyperdrive
  }
}
