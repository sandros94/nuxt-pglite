# Nuxt PGlite

[![npm version](https://npmx.dev/api/registry/badge/version/nuxt-pglite?name=true)](https://npmx.dev/package/nuxt-pglite) [![npm downloads](https://npmx.dev/api/registry/badge/downloads/nuxt-pglite)](https://npmx.dev/package/nuxt-pglite)

Run Postgres inside a Nuxt app with [PGlite](https://pglite.dev), a build of PostgreSQL for WebAssembly.

- [In the browser](https://nuxt-pglite.s94.dev/guide/app), keep data on the device and update Vue components when a query result changes.
- [On the server](https://nuxt-pglite.s94.dev/guide/server), let Nitro routes share a database on disk. You can run both. They store data separately.
- [During development](https://nuxt-pglite.s94.dev/guide/socket), connect `pg`, Drizzle or `psql` to a local Postgres URL. No container to start, no asking your project manager for one more development database.

[Try the departure board](https://nuxt-pglite.s94.dev/) · [Documentation](https://nuxt-pglite.s94.dev/guide) · [API reference](https://nuxt-pglite.s94.dev/reference/exports)

## Install

In a Nuxt 4.7 or later project:

```sh
npm install nuxt-pglite @electric-sql/pglite
```

## Choose where your query runs

### In a Vue component

Enable the browser database. Leave out `server: { enabled: false }` if you also want the server database.

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['nuxt-pglite'],
  pglite: {
    app: { enabled: true, options: { dataDir: 'idb://my-app' } },
    server: { enabled: false },
  },
})
```

```vue
<!-- app/components/Die.client.vue -->
<script setup lang="ts">
const roll = ref<number>()

async function rollDie() {
  const pg = await usePGlite()
  const { rows } = await pg.query<{ roll: number }>('SELECT 1 + floor(random() * 6)::int AS roll')
  roll.value = rows[0]?.roll
}
</script>

<template>
  <button @click="rollDie">Roll a die</button>
  <output>{{ roll }}</output>
</template>
```

Add `<Die />` to `app/app.vue`. The query runs in a worker. For a list that updates across tabs, try [live queries](https://nuxt-pglite.s94.dev/guide/app/live-queries).

### In a server route

The module enables the server database by default. It opens `.data/pglite` on the first call.

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['nuxt-pglite'],
})
```

```ts
// server/api/time.get.ts
export default defineEventHandler(async () => {
  const pg = await usePGlite()
  const { rows } = await pg.query('SELECT now() AS time')
  return rows[0]
})
```

Run `npx nuxt dev` and open `/api/time`. To keep data across deployments, give one server process a [persistent volume](https://nuxt-pglite.s94.dev/deploy/docker).

### Through your Postgres driver

Keep your existing driver and read `process.env.DATABASE_URL` on the server. If you already set that variable, unset it before starting Nuxt to use the local database.

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['nuxt-pglite'],
  pglite: {
    server: { enabled: false },
    socket: true,
  },
})
```

`npx nuxt dev` prints a Postgres URL and sets it in the Nuxt process. The socket stops with Nuxt. In production, set `DATABASE_URL` to your own Postgres instance. [Build a route with `pg`](https://nuxt-pglite.s94.dev/guide/socket/development-only).

## Develop and deploy

- [Run SQL and seed data in DevTools](https://nuxt-pglite.s94.dev/guide/devtools)
- [Apply SQL migrations](https://nuxt-pglite.s94.dev/recipes/migrations)
- [Give each test a fresh database](https://nuxt-pglite.s94.dev/recipes/testing/isolation)
- Deploy to [Docker](https://nuxt-pglite.s94.dev/deploy/docker), [Netlify](https://nuxt-pglite.s94.dev/deploy/netlify), [Neon](https://nuxt-pglite.s94.dev/deploy/neon), [Cloudflare Workers](https://nuxt-pglite.s94.dev/deploy/cloudflare) or [another Postgres host](https://nuxt-pglite.s94.dev/deploy/postgres).

## Contribute

Clone the repository and install Node.js 24.17 or later and the pnpm version in `package.json`.

```sh
pnpm install
pnpm dev:prepare
pnpm dev
```

`pnpm dev` opens `playgrounds/basic`. Use `pnpm -F ./playgrounds/nuxt-4-cloudflare dev` for a specific playground or `pnpm run docs` for the docs site.

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm exec playwright install chromium
pnpm test:browser
```

`pnpm build` builds the package. Run `pnpm dev:prepare` again to point the playgrounds back at the source.

<details>
<summary>Check the suite against the Nuxt 5 nightly</summary>

In a disposable copy, add these overrides to `pnpm-workspace.yaml`:

```yaml
overrides:
  nuxt: npm:nuxt-nightly@5x
  '@nuxt/kit': npm:@nuxt/kit-nightly@5x
  '@nuxt/schema': npm:@nuxt/schema-nightly@5x
```

```sh
pnpm install --no-frozen-lockfile
pnpm dev:prepare
pnpm typecheck
pnpm test
```

</details>

<p align="center" style="margin-top: 4rem;">
  Sponsored by&emsp;<a href="https://neon.com" rel="sponsored">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/public/neon-logo-dark-color.svg">
      <img src="docs/public/neon-logo-light-color.svg" alt="Neon" height="24" align="top">
    </picture>
  </a>
</p>

## License

<!-- automd:contributors license=MIT -->

Published under the [MIT](https://github.com/sandros94/nuxt-pglite/blob/main/LICENSE) license. Made by [community](https://github.com/sandros94/nuxt-pglite/graphs/contributors) 💛 <br><br> <a href="https://github.com/sandros94/nuxt-pglite/graphs/contributors"> <img src="https://contrib.rocks/image?repo=sandros94/nuxt-pglite" /> </a>

<!-- /automd -->
