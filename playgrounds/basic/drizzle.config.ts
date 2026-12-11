import { defineConfig } from 'drizzle-kit'

// No `push`/`migrate`: `init` in `server/pglite.config.ts` applies the files in `out`, and pushing would bypass them.
export default defineConfig({
  out: './server/database/migrations',
  schema: './server/database/schema.ts',
  dialect: 'postgresql',
  dbCredentials: {
    // The development socket. Keep the port in sync with `nuxt.config.ts`.
    url: 'postgres://postgres@127.0.0.1:5455/postgres',
  },
})
