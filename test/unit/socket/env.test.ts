import { describe, expect, it } from 'vitest'

import { resolveSocketEnv } from '../../../src/runtime/socket/env'

const url = 'postgres://postgres@127.0.0.1:5433/postgres'

describe('resolveSocketEnv', () => {
  it('exports DATABASE_URL by default', () => {
    expect(resolveSocketEnv({}, url)).toEqual({ DATABASE_URL: url })
  })

  it('renames the variable with a string', () => {
    expect(resolveSocketEnv({ env: 'PG_URL' }, url)).toEqual({ PG_URL: url })
  })

  it('exports nothing with false, a provider included', () => {
    expect(resolveSocketEnv({ env: false }, url)).toEqual({})
    expect(resolveSocketEnv({ env: false, provider: 'netlify' }, url)).toEqual({})
  })

  it('calls functions with the URL and exports strings as they are', () => {
    expect(
      resolveSocketEnv(
        { env: { DATABASE_URL: (u) => u, POOLED_URL: (u) => `${u}?pool=1`, DB_DRIVER: 'server' } },
        url,
      ),
    ).toEqual({ DATABASE_URL: url, POOLED_URL: `${url}?pool=1`, DB_DRIVER: 'server' })
  })

  it('exports only the provider preset, without DATABASE_URL', () => {
    expect(resolveSocketEnv({ provider: 'netlify' }, url)).toEqual({
      NETLIFY_DB_URL: url,
      NETLIFY_DB_DRIVER: 'server',
    })
  })

  it('sets only the local Hyperdrive binding with a placeholder password', () => {
    expect(resolveSocketEnv({ provider: 'cloudflare' }, url)).toEqual({
      CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE:
        'postgres://postgres:local@127.0.0.1:5433/postgres',
    })
  })

  it('preserves the binding name and only changes the password in the Hyperdrive URL', () => {
    const provider = { cloudflare: { hyperdrive: 'LibraryDb' } }
    const socket = 'postgres://read%40only@[::1]:49152/my%20books'
    expect(resolveSocketEnv({ provider, env: 'DATABASE_URL' }, socket)).toEqual({
      CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_LibraryDb:
        'postgres://read%40only:local@[::1]:49152/my%20books',
      DATABASE_URL: socket,
    })
  })

  it('skips Hyperdrive URL checks when env overrides or disables the binding', () => {
    const provider = { cloudflare: { hyperdrive: 'DB' } }
    const env = { CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_DB: 'custom' }
    const socket = 'postgres://postgres@localhost:5432/postgres?host=%2Ftmp%2Fpg'
    expect(resolveSocketEnv({ provider, env }, socket)).toEqual(env)
    expect(resolveSocketEnv({ provider, env: false }, socket)).toEqual({})
  })

  it.each(['', '.', '..'])('rejects a database name that leaves the URL path empty: %j', (name) => {
    const socket = `postgres://postgres@localhost:5432/${name}`
    expect(() => resolveSocketEnv({ provider: 'cloudflare' }, socket)).toThrow(/database name/)
  })

  it.each(['', ' ', 'DB=other', 'DB\0other'])(
    'rejects unusable binding names: %j',
    (hyperdrive) => {
      const provider = { cloudflare: { hyperdrive } }
      expect(() => resolveSocketEnv({ provider }, url)).toThrow(/binding name/)
    },
  )

  it('does not redirect a Unix socket to localhost over TCP', () => {
    const socket = 'postgres://postgres@localhost:5432/postgres?host=%2Ftmp%2Fpg'
    expect(() => resolveSocketEnv({ provider: 'cloudflare' }, socket)).toThrow(/socket\.path/)
  })

  it('merges env over the provider preset', () => {
    expect(
      resolveSocketEnv(
        { provider: 'netlify', env: { NETLIFY_DB_DRIVER: 'serverless', DATABASE_URL: (u) => u } },
        url,
      ),
    ).toEqual({ NETLIFY_DB_URL: url, NETLIFY_DB_DRIVER: 'serverless', DATABASE_URL: url })
    expect(resolveSocketEnv({ provider: 'netlify', env: 'DATABASE_URL' }, url)).toEqual({
      NETLIFY_DB_URL: url,
      NETLIFY_DB_DRIVER: 'server',
      DATABASE_URL: url,
    })
  })
})
