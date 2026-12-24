import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { resolveNuxtSocketEnv } from '../../../src/server'

const url = 'postgres://postgres@127.0.0.1:5433/postgres'
const external = 'postgres://external.invalid/app'

describe('Nuxt socket exports', () => {
  const logger = { warn: vi.fn<(message: string) => void>() }

  beforeEach(() => {
    vi.stubEnv('DATABASE_URL', undefined)
    vi.stubEnv('NUXT_DATABASE_URL', undefined)
    logger.warn.mockClear()
  })
  afterEach(() => vi.unstubAllEnvs())

  it('only adds NUXT_DATABASE_URL to the defaults for an empty declared key', () => {
    expect(resolveNuxtSocketEnv({}, url, { logger })).toEqual({ DATABASE_URL: url })
    const options = { databaseUrl: '', logger }
    expect(resolveNuxtSocketEnv({}, url, options)).toEqual({
      DATABASE_URL: url,
      NUXT_DATABASE_URL: url,
    })
    expect(resolveNuxtSocketEnv({ env: 'DATABASE_URL' }, url, options)).toEqual({
      DATABASE_URL: url,
    })
    expect(resolveNuxtSocketEnv({ env: false }, url, options)).toEqual({})
    expect(resolveNuxtSocketEnv({ provider: 'cloudflare' }, url, options)).toEqual({
      CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE:
        'postgres://postgres:local@127.0.0.1:5433/postgres',
    })
    expect(resolveNuxtSocketEnv({ provider: 'netlify' }, url, options)).toEqual({
      NETLIFY_DB_URL: url,
      NETLIFY_DB_DRIVER: 'server',
    })
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it.each([
    { existing: 'DATABASE_URL', env: undefined },
    { existing: 'NUXT_DATABASE_URL', env: undefined },
    { existing: 'DATABASE_URL', env: 'NUXT_DATABASE_URL' },
    { existing: 'NUXT_DATABASE_URL', env: 'DATABASE_URL' },
  ])('skips both URLs with $existing set and env: $env', ({ existing, env }) => {
    vi.stubEnv(existing, external)
    expect(resolveNuxtSocketEnv({ env }, url, { databaseUrl: '', logger })).toEqual({})
    expect(logger.warn).toHaveBeenCalledOnce()
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(existing))
    expect(logger.warn).not.toHaveBeenCalledWith(expect.stringContaining(external))
  })

  it('keeps unrelated exports when the app already has a database URL', () => {
    const env = { DATABASE_URL: url, NUXT_DATABASE_URL: url, PGSSLMODE: 'disable' }
    expect(resolveNuxtSocketEnv({ env }, url, { databaseUrl: external, logger })).toEqual({
      PGSSLMODE: 'disable',
    })
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('runtimeConfig.databaseUrl'))
  })

  it('warns once without printing either preconfigured URL', () => {
    vi.stubEnv('DATABASE_URL', external)
    vi.stubEnv('NUXT_DATABASE_URL', 'postgres://second.invalid/app')
    expect(resolveNuxtSocketEnv({}, url, { logger })).toEqual({})
    expect(logger.warn).toHaveBeenCalledOnce()
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('Clear DATABASE_URL and NUXT_DATABASE_URL'),
    )
    expect(logger.warn).not.toHaveBeenCalledWith(expect.stringContaining('postgres://'))
  })
})
