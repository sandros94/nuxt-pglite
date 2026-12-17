---
seo:
  title: Nuxt PGlite | Postgres in the browser, on the server or just for development
  description: Run Postgres inside your Nuxt app. Store data on a device, share a database across server routes or connect your usual Postgres tools to a local URL.
---

::u-page-hero
---
orientation: horizontal
ui:
  container: 'py-8 sm:py-12 lg:py-24 gap-5 sm:gap-y-6 lg:gap-12'
  title: 'text-3xl min-[360px]:text-4xl sm:text-6xl'
  description: 'mt-3 sm:mt-6 text-base sm:text-lg'
  footer: 'mt-5'
---
#top
:hero-background

#title
[Postgres]{.text-primary} inside Nuxt

#description
Run [PGlite](https://pglite.dev) in the browser, on your server or just for development. No separate database to install.

#links
  :::u-button
  ---
  to: /guide/quick-start
  size: xl
  trailing-icon: i-lucide-arrow-right
  ---
  First query
  :::

  :::u-button
  ---
  to: /guide/installation
  color: neutral
  variant: outline
  size: xl
  icon: i-lucide-download
  ---
  Install
  :::

#default
  :::u-tabs
  ---
  class: 'min-w-0 w-full max-w-2xl mx-auto lg:min-h-120'
  ui:
    trigger: 'justify-center px-1 sm:px-3'
    content: 'min-w-0'
  unmountOnHide: false
  items:
    - label: Board
      slot: board
    - label: Server SQL
      slot: server
    - label: Browser SQL
      slot: browser
  ---
  #board
  Everyone sees the same trains. Pin a destination and reload. Only this browser remembers your pin.

  :pglite-departures

  #server
  A train leaves every two minutes. Postgres calculates the next departure for each line.

  ```sql
  -- departures
  ```

  [How the board works on Netlify](/deploy/netlify)

  #browser
  PGlite stores one row per pin. A live query watches the table. The last query adds or removes the destination you clicked (`$1`).

  ```sql
  -- pins
  ```

  [Run SQL in your browser](/guide/app)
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
