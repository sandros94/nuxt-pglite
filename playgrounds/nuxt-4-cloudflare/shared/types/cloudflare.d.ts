/// <reference types="@cloudflare/workers-types" />

/**
 * Keep in sync with `wrangler.jsonc`. In `shared/`, which Nuxt 4's app and
 * server projects both include: the app project checks the server routes too,
 * for the typed `useFetch`.
 */
declare namespace Cloudflare {
  interface Env {
    HYPERDRIVE: Hyperdrive
  }
}
