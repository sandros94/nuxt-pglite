---
seo:
  title: Nuxt PGlite | Postgres in the browser, on the server or just for development
  description: Run Postgres inside your Nuxt app. Store data on a device, share a database across server routes or connect your usual Postgres tools to a local URL.
---

::u-page-hero{class="dark:bg-gradient-to-b from-neutral-900 to-neutral-950"}
#top
:hero-background

#title
[Postgres]{.text-primary} inside Nuxt

#description
Run [PGlite](https://pglite.dev) in the browser, on the server or both. If you only need a local database for development, connect your usual Postgres driver to it.

#links
  :::u-button
  ---
  to: /guide/quick-start
  size: xl
  trailing-icon: i-lucide-arrow-right
  ---
  Run your first query
  :::

  :::u-button
  ---
  to: /guide/installation
  color: neutral
  variant: outline
  size: xl
  icon: i-lucide-download
  ---
  Install the module
  :::
::

::u-page-section
#title
Where should the data live?

#features
  :::u-page-feature
  ---
  icon: i-lucide-monitor-smartphone
  to: /guide/app
  ---
  #title
  On this device

  #description
  Keep a draft in IndexedDB. Edit it in one tab and watch a live query update the other, without a request to your server.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-server
  to: /guide/server
  ---
  #title
  On your Nuxt server

  #description
  Share a database across requests. Nitro opens it on first use and stores its files on disk.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-plug
  to: /guide/socket
  ---
  #title
  On each developer’s machine

  #description
  Start Nuxt and get a Postgres URL for `pg`, Drizzle and `psql`. No container, no extra managed database. Your project manager can close that ticket.
  :::
::

::u-page-section
#title
One query, two dice

#description
Roll in your browser, then fetch the server’s roll. Both databases run the SQL below. Only the second button calls the API.

#default
  :::pglite-dice
  :::

  ```sql
  SELECT 1 + floor(random() * 6)::int AS roll
  ```

  [Build both examples](/guide/quick-start) or [edit SQL in your browser](/guide/app).
::

::u-page-section
#title
From development to deployment

#features
  :::u-page-feature
  ---
  icon: i-lucide-terminal
  to: /guide/devtools
  ---
  #title
  Inspect the database

  #description
  Run SQL, load sample rows or open Drizzle Studio from Nuxt DevTools.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-test-tube
  to: /recipes/testing
  ---
  #title
  Test with your schema

  #description
  Run migrations once and give each test a copy it can change.
  :::

  :::u-page-feature
  ---
  icon: i-lucide-cloud-upload
  to: /deploy
  ---
  #title
  Choose a deployment

  #description
  Keep PGlite on a Docker volume or connect to Postgres on Netlify, Neon, Cloudflare Workers or your own host.
  :::
::
