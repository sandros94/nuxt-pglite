import { parseSync } from 'oxc-parser'
import { describe, expect, it } from 'vitest'

import { transformConfig } from '../../../src/runtime/config/targets'
import type { ConfigTarget } from '../../../src/runtime/config/targets'

const SERVER_FILE = '/app/server/pglite.config.ts'
const APP_FILE = '/app/app/pglite.config.ts'

const DEV = { dev: true }
const PRODUCTION = { dev: false }

const APP_CONFIG = `
import { vector } from '@electric-sql/pglite-pgvector'
import { citext } from '@electric-sql/pglite/contrib/citext'
import { live } from '@electric-sql/pglite/live'
import * as browser from './browser'
import type { Row } from './types'

const stored = localStorage.getItem('prefix')
const greet = (name: string) => \`hello \${name}\`

console.log('evaluated')

export default definePGliteAppConfig({
  extensions: { vector },
  mainThreadExtensions: { live },
  init: async (pg) => {
    await browser.open(pg, stored)
    await pg.query<Row>(greet('app'))
  },
  $development: { extensions: { vector, citext }, devtoolsActions: [] },
})
`

describe('transformConfig', () => {
  describe('for the server', () => {
    it('keeps the file as written, without the call to the helper', () => {
      const code = transform(
        `
          import { readFileSync } from 'node:fs'
          import { citext } from '@electric-sql/pglite/contrib/citext'
          const secret = readFileSync('/run/secrets/db', 'utf8')
          console.log('evaluated')
          export default definePGliteServerConfig({
            extensions: { citext },
            init: (pg) => pg.exec(secret),
            $development: { init: (pg) => pg.exec('dev') },
            $production: { init: (pg) => pg.exec('prod') },
          })
        `,
        'server',
      )

      expect(squash(code)).toBe(
        squash(`
          import { readFileSync } from 'node:fs'
          import { citext } from '@electric-sql/pglite/contrib/citext'
          const secret = readFileSync('/run/secrets/db', 'utf8')
          console.log('evaluated')
          export default ({
            extensions: { citext },
            init: (pg) => pg.exec(secret),
            $development: { init: (pg) => pg.exec('dev') },
            $production: { init: (pg) => pg.exec('prod') },
          })
        `),
      )
    })
  })

  describe('for the main thread', () => {
    it('leaves out the Postgres extensions, which load in the worker', () => {
      const code = transform(APP_CONFIG, 'app')

      expect(code).toContain("import { live } from '@electric-sql/pglite/live'")
      expect(code).toContain("import * as browser from './browser'")
      expect(code).toContain('const stored =')
      expect(code).toContain('const greet =')
      expect(code).toContain("console.log('evaluated')")
      expect(squash(code)).toContain(squash('$development: { devtoolsActions: [] }'))
      expect(code).not.toContain('pgvector')
      expect(code).not.toContain('citext')
    })
  })

  describe('for the worker', () => {
    it('keeps the Postgres extensions alone, and nothing the file runs when it loads', () => {
      const code = transform(APP_CONFIG, 'worker')

      expect(squash(code)).toBe(
        squash(`
          import { vector } from '@electric-sql/pglite-pgvector'
          import { citext } from '@electric-sql/pglite/contrib/citext';
          export default ({
            extensions: { vector },
            $development: { extensions: { vector, citext }},
          })
        `),
      )
    })

    it('leaves out an import that only runs code, and a value only the main thread reads', () => {
      const code = transform(
        `
          import './polyfill'
          import { vector } from '@electric-sql/pglite-pgvector'
          export const title = document.title
          export default definePGliteAppConfig({ extensions: { vector }, init: () => title })
        `,
        'worker',
      )

      expect(squash(code)).toBe(
        squash(`
          import { vector } from '@electric-sql/pglite-pgvector';
          export default ({ extensions: { vector }})
        `),
      )
    })

    it('refuses a statement that sets what `extensions` uses, which it would leave out', () => {
      const code = `const extensions = {}\nextensions.vector = vector\nexport default { extensions }`
      const declaredInBlock = `import { vector } from './vector'\nif (true) { var loaded = { vector } }\nexport default { extensions: loaded }`

      expect(() => transform(code, 'worker')).toThrow(
        new Error(
          `[nuxt-pglite] ${APP_FILE}:2:1: this statement names \`extensions\`, which \`extensions\` uses, and is not a declaration: the worker loads only the imports and declarations \`extensions\` uses, so give \`extensions\` its value where it is declared`,
        ),
      )
      // A `var` in a block is declared by its statement, which stays.
      expect(squash(transform(declaredInBlock, 'worker'))).toBe(squash(declaredInBlock))
    })
  })

  describe('with the environment of the build', () => {
    const code = `
      import { faker } from '@faker-js/faker'
      import { pg_stat_statements } from '@electric-sql/pglite/contrib/pg_stat_statements'
      import { snapshot } from './snapshot'

      const schema = 'CREATE TABLE users (name text)'

      async function seedUsers(pg) {
        await pg.query('INSERT INTO users VALUES ($1)', [fullName()])
      }

      const fullName = () => faker.person.fullName()

      export default definePGliteServerConfig({
        init: (pg) => pg.exec(schema),
        $development: {
          extensions: { pg_stat_statements },
          init: async (pg) => {
            await pg.exec(schema)
            await seedUsers(pg)
          },
        },
        $production: { loadDataDir: snapshot },
      })
    `

    it('keeps for a build the override it applies, with what only that override uses', () => {
      const production = transform(code, 'server', PRODUCTION)

      expect(squash(production)).toBe(
        squash(`
          import { snapshot } from './snapshot'
          const schema = 'CREATE TABLE users (name text)';
          export default ({
            init: (pg) => pg.exec(schema),
            $production: { loadDataDir: snapshot },
          })
        `),
      )
    })

    it('keeps for `nuxt dev` the development override, through the functions it calls', () => {
      const development = transform(code, 'server', DEV)

      expect(development).toContain('@faker-js/faker')
      expect(development).toContain('pg_stat_statements')
      expect(development).toContain('async function seedUsers')
      expect(development).toContain('const fullName')
      expect(development).not.toContain('$production')
      expect(development).not.toContain('./snapshot')
    })

    it('keeps both overrides without one', () => {
      const untouched = transform(code, 'server')

      expect(untouched.match(/\$(?:development|production)\b/g)).toHaveLength(2)
      expect(untouched).toContain('@faker-js/faker')
      expect(untouched).toContain('./snapshot')
    })

    it.each(['server', 'app'] as const)(
      'leaves the DevTools actions of the %s out of a build, with what only they use',
      (target) => {
        const withActions = `
          import { seed } from './seed'
          export default {
            init,
            devtoolsActions: [{ id: 'seed', label: 'Seed', run: seed }],
            $production: { devtoolsActions: [{ id: 'seed', label: 'Seed again', run: seed }] },
          }
        `

        expect(squash(transform(withActions, target, PRODUCTION))).toBe(
          squash('export default { init, $production: {}, }'),
        )
        expect(transform(withActions, target, DEV)).toContain("label: 'Seed', run: seed")
        expect(transform(withActions, target)).toContain('Seed again')
      },
    )
  })

  describe('with code only a dropped override uses', () => {
    it('keeps what runs when the file loads, and what nothing names', () => {
      const code = transform(
        `
          import './polyfill'
          import { unnamed } from './unnamed'
          import { fixtures } from './fixtures'
          import { rows } from './rows'
          const loaded = fixtures.load()
          function idle() {}
          export function shared() { return rows }
          register(loaded)
          export default definePGliteServerConfig({ $development: { init: () => loaded } })
        `,
        'server',
        PRODUCTION,
      )

      expect(squash(code)).toBe(
        squash(`
          import './polyfill'
          import { unnamed } from './unnamed'
          import { fixtures } from './fixtures'
          import { rows } from './rows'
          const loaded = fixtures.load()
          function idle() {}
          export function shared() { return rows }
          register(loaded)
          export default ({})
        `),
      )
    })

    it('does not take a local name for the top-level binding it shadows', () => {
      const code = transform(
        `
          import { secret } from './secret'
          export default definePGliteServerConfig({
            init: () => { const secret = 'local'; return secret },
            $development: { init: () => secret },
          })
        `,
        'server',
        PRODUCTION,
      )

      expect(code).not.toContain('./secret')
    })

    it('turns an import left with types alone into a type import, which loads nothing', () => {
      const code = transform(
        `
          import { devSeed, type Seed } from './seed'
          export default definePGliteServerConfig({
            init: (pg) => {
              const rows: (typeof devSeed)[] = []
              return pg.exec(String(rows.length) as Seed)
            },
            $development: { init: (pg) => pg.exec(devSeed) },
          } satisfies Record<string, unknown>)
        `,
        'server',
        PRODUCTION,
      )

      expect(code).toContain('import type { Seed } from "./seed"')
      expect(code).not.toContain('$development')
    })

    it('splits an import and a declaration by the names still in use', () => {
      const code = transform(
        `
          import base, { devOnly, kept as renamed } from './values'
          const seed = () => devOnly, migrate = () => renamed + base
          export default definePGliteServerConfig({
            init: migrate,
            $development: { init: seed },
          })
        `,
        'server',
        PRODUCTION,
      )

      expect(squash(code)).toBe(
        squash(`
          import base, { kept as renamed } from "./values"
          const migrate = () => renamed + base
          export default ({
            init: migrate})
        `),
      )
    })

    it('follows a name used as a JSX element', () => {
      const code = transform(
        `
          import { Card } from './card'
          import { DevCard } from './dev-card'
          const Local = () => <Card />
          export default definePGliteAppConfig({
            render: () => <Local />,
            $development: { render: () => <DevCard /> },
          })
        `,
        'app',
        PRODUCTION,
        '/app/app/pglite.config.tsx',
      )

      expect(code).toContain('./card')
      expect(code).toContain('const Local')
      expect(code).not.toContain('./dev-card')
    })

    it.each([
      [
        'a call in parentheses',
        `const run = mig\nfunction seed() {}\n(async () => { await run() })()`,
        `const run = mig;\n(async () => { await run() })()`,
      ],
      [
        'a statement written with its `;` in front',
        `const run = mig\nconst seed = () => 1\n;[1, 2].forEach(run)`,
        `const run = mig;[1, 2].forEach(run)`,
      ],
      [
        'the same after an import',
        `import { run } from './run'\nimport { seed } from './seed'\n;(globalThis as any).run = run`,
        `import { run } from './run';(globalThis as any).run = run`,
      ],
    ])(
      'ends the statement before one it drops, so that it does not run into %s',
      (_name, statements, kept) => {
        const code = transform(
          `${statements}\nexport default definePGliteServerConfig({ init: run, $development: { init: seed } })`,
          'server',
          PRODUCTION,
        )

        expect(parseSync(SERVER_FILE, code).errors).toEqual([])
        expect(code.trim()).toBe(`${kept}\nexport default ({ init: run})`)
      },
    )

    it('leaves out the comments of what it drops', () => {
      const code = transform(
        `
          // Fake people for the development database.
          import { faker } from '@faker-js/faker'
          import { live } from '@electric-sql/pglite/live'
          export default definePGliteAppConfig({
            mainThreadExtensions: { live } /* end of live */, // after live
            // development note
            $development: { init: () => faker } // trailing
            ,
          })
        `,
        'app',
        PRODUCTION,
      )

      expect(squash(code)).toBe(
        squash(`
          import { live } from '@electric-sql/pglite/live'
          export default ({
            mainThreadExtensions: { live }})
        `),
      )
    })

    it.each(['server', 'app', 'worker'] as const)(
      'returns code that parses for %s, wherever the commas and comments are',
      (target) => {
        const code = transform(
          `
            export default {
              extensions: {} /* worker */, // worker
              init: () => {} // main
              ,
              $production: { extensions: {} /* worker */, init: () => {} /* main */ } /* override */,
              $development: {} // dropped
            }
          `,
          target,
          PRODUCTION,
        )

        expect(parseSync(SERVER_FILE, code).errors).toEqual([])
      },
    )
  })

  describe('with the helper', () => {
    it.each([
      ['the global one', 'definePGliteServerConfig', ''],
      [
        "core's, imported from the package",
        'definePGliteConfig',
        "import { definePGliteConfig } from 'nuxt-pglite/core'\n",
      ],
      [
        "core's, imported from the alias",
        'definePGliteConfig',
        "import { definePGliteConfig } from '#pglite/core'\n",
      ],
      [
        "core's, by a type-only import",
        'definePGliteConfig',
        "import type { definePGliteConfig } from 'nuxt-pglite/core'\n",
      ],
    ])('removes the call to %s, with its import', (_name, helper, imports) => {
      const code = transform(
        `${imports}export default ${helper}({ init }) satisfies object`,
        'server',
      )

      expect(squash(code)).toBe(squash('export default ({ init }) satisfies object'))
    })

    it("removes the call to core's, imported under another name", () => {
      const code = transform(
        "import { definePGliteConfig as define } from 'nuxt-pglite/core'\nexport default define({ init })",
        'server',
      )

      expect(squash(code)).toBe(squash('export default ({ init })'))
    })

    it('takes a bare object literal, whatever TypeScript wraps it in', () => {
      expect(squash(transform('export default { init }', 'server'))).toBe(
        squash('export default { init }'),
      )
      expect(squash(transform('export default ({ extensions } as const)!', 'app'))).toBe(
        squash('export default ({} as const)!'),
      )
    })
  })

  describe('with an override that is not an object literal', () => {
    it('keeps it whole', () => {
      const code = transform(
        "import { development } from './development'\nexport default { $development: development }",
        'worker',
        DEV,
      )

      expect(code).toContain('./development')
    })
  })

  describe('with a source map', () => {
    it('shows of the file only what the target keeps', () => {
      const { map } = transformConfig(APP_CONFIG, APP_FILE, 'app')

      const [content] = map.sourcesContent ?? []

      expect(content).toHaveLength(APP_CONFIG.length)
      expect(content?.split('\n')).toHaveLength(APP_CONFIG.split('\n').length)
      expect(content).toContain('mainThreadExtensions: { live }')
      expect(content).not.toContain('pgvector')
      expect(content).not.toContain('citext')
    })
  })

  describe('with a file it cannot read key by key', () => {
    const literalRule =
      'the default export must be `definePGliteServerConfig({ … })` with an object literal, so that a build can leave out the override it does not use'
    const anotherCall =
      'the default export must be the config, alone or in `definePGliteServerConfig({ … })`: another call could add an override to it'
    const plainKeys =
      'the top level of the config takes plain keys only (no spread, no computed key): either could carry an override'
    const oneArgument = '`definePGliteServerConfig()` takes the config alone, an object literal'

    it.each([
      [
        'no default export',
        'export const config = {}',
        '1:1: no default export: the file must `export default definePGliteServerConfig({ … })`',
      ],
      [
        'a second default export',
        'export default { init }\nexport default { dispose }',
        '2:1: more than one default export: keep the one that holds the config',
      ],
      ['a variable', 'const config = {}\nexport default config', `2:16: ${literalRule}`],
      [
        'a default export by name',
        'const config = {}\nexport { config as default }',
        `2:1: ${literalRule}`,
      ],
      [
        'a call as the argument',
        'export default definePGliteServerConfig(load())',
        `1:41: ${literalRule}`,
      ],
      [
        'a second argument',
        'export default definePGliteServerConfig({ init }, base)',
        `1:16: ${oneArgument}`,
      ],
      ['no argument', 'export default definePGliteServerConfig()', `1:16: ${oneArgument}`],
      [
        'a spread argument',
        'export default definePGliteServerConfig(...configs)',
        `1:16: ${oneArgument}`,
      ],
      ['another function', 'export default defu({ init }, base)', `1:16: ${anotherCall}`],
      [
        'a method of the same name',
        'export default helpers.definePGliteServerConfig({ init })',
        `1:16: ${anotherCall}`,
      ],
      [
        'a helper declared in the file',
        'const definePGliteServerConfig = (config: object) => ({ ...config, ...base })\nexport default definePGliteServerConfig({ init })',
        '1:1: `definePGliteServerConfig` is declared in this file: use the one `nuxt-pglite` provides, which returns the config as it is',
      ],
      [
        'a helper imported from another module',
        "import definePGliteServerConfig from './with-defaults'\nexport default definePGliteServerConfig({ init })",
        '1:1: `definePGliteServerConfig` is imported from "./with-defaults": use the one `nuxt-pglite` provides, which returns the config as it is',
      ],
      [
        'a spread at the top level',
        'export default definePGliteServerConfig({ ...base, init })',
        `1:43: ${plainKeys}`,
      ],
      [
        'a computed key at the top level',
        "export default definePGliteServerConfig({ ['$dev' + 'elopment']: {} })",
        `1:43: ${plainKeys}`,
      ],
      [
        'the global helper, imported from core',
        "import { definePGliteServerConfig } from 'nuxt-pglite/core'\nexport default definePGliteServerConfig({ init })",
        '1:1: `definePGliteServerConfig` is imported from "nuxt-pglite/core": use the one `nuxt-pglite` provides, which returns the config as it is',
      ],
      [
        "core's helper without its import",
        'export default definePGliteConfig({ init })',
        '1:16: `definePGliteConfig` is not imported: import it from `nuxt-pglite/core`, or call `definePGliteServerConfig`, which needs no import',
      ],
      [
        "core's helper imported from another module",
        "import { definePGliteConfig } from './with-defaults'\nexport default definePGliteConfig({ init })",
        '1:1: `definePGliteConfig` is imported from "./with-defaults": use the one `nuxt-pglite/core` exports, which returns the config as it is',
      ],
      [
        'an option that is a plain value',
        "export default definePGliteServerConfig({\n  dataDir: 'memory://',\n})",
        '2:3: `dataDir` is a plain value, which this file does not take: in a Nuxt app set `pglite.server.options.dataDir` in `nuxt.config`, elsewhere pass it in `options` where the instance is created.',
      ],
      [
        'an override for tests',
        'export default definePGliteServerConfig({ $test: {} })',
        '1:43: `$test` is not an override of this file: pass what only tests need to `createTestDatabase()`, or branch on `import.meta.test` inside `init`.',
      ],
      [
        'a plain value in an override',
        "export default definePGliteServerConfig({\n  $development: { dataDir: 'memory://' },\n})",
        '2:19: `dataDir` is a plain value, which this file does not take: in a Nuxt app set `pglite.server.options.dataDir` in `nuxt.config`, elsewhere pass it in `options` where the instance is created.',
      ],
      [
        'an override in an override',
        'export default definePGliteServerConfig({ $development: { $production: {} } })',
        '1:59: `$production` is inside `$development`: an override takes no override of its own',
      ],
    ])('refuses %s', (_name, code, message) => {
      expect(() => transformConfig(code, SERVER_FILE, 'server')).toThrow(
        new Error(`[nuxt-pglite] ${SERVER_FILE}:${message}`),
      )
    })

    it('names the option and the helper of the side the file belongs to', () => {
      expect(() => transform("export default { dataDir: 'idb://app' }", 'app')).toThrow(
        /set `pglite\.app\.options\.dataDir` in `nuxt\.config`/,
      )
      expect(() => transform('export default { id: "tab" }', 'worker')).toThrow(
        /set `pglite\.app\.options\.id` in `nuxt\.config`/,
      )
      expect(() => transform('export default definePGliteClientConfig({})', 'app')).toThrow(
        /`definePGliteClientConfig` is now `definePGliteAppConfig`: rename it$/,
      )
    })

    it.each([
      ['definePGliteServerConfig', 'app', "the server instance's config", 'server'],
      ['definePGliteConfig', 'app', "the server instance's config", 'server'],
      ['definePGliteConfig', 'worker', "the server instance's config", 'server'],
      ['definePGliteAppConfig', 'server', "the in-browser instance's config", 'app'],
      ['definePGliteClientConfig', 'server', "the in-browser instance's config", 'app'],
    ] as const)(
      'refuses `%s` in the file of the %s, with where its config goes',
      (name, target, owner, directory) => {
        expect(() => transform(`export default ${name}({})`, target)).toThrow(
          new Error(
            `[nuxt-pglite] ${target === 'server' ? SERVER_FILE : APP_FILE}:1:16: \`${name}\` holds ${owner}, and this file is not it: move the config to \`pglite.config.ts\` in the ${directory} directory`,
          ),
        )
      },
    )

    it("refuses core's helper in the app's file by the name it is exported under", () => {
      const imported =
        "import { definePGliteConfig as define } from 'nuxt-pglite/core'\nexport default define({})"

      expect(() => transform(imported, 'app')).toThrow(
        new Error(
          `[nuxt-pglite] ${APP_FILE}:2:16: \`definePGliteConfig\` holds the server instance's config, and this file is not it: move the config to \`pglite.config.ts\` in the server directory`,
        ),
      )
    })

    it('refuses a helper the file declares itself, whatever declares it', () => {
      const wrapped = `import { wrap } from './wrap'\nconst definePGliteServerConfig = wrap((config) => config)\nexport default definePGliteServerConfig({})`

      expect(() => transform(wrapped, 'server')).toThrow(
        new Error(
          `[nuxt-pglite] ${SERVER_FILE}:2:1: \`definePGliteServerConfig\` is declared in this file: use the one \`nuxt-pglite\` provides, which returns the config as it is`,
        ),
      )
    })

    it('names the key that was renamed', () => {
      expect(() => transform('export default { clientExtensions: {} }', 'app')).toThrow(
        /`clientExtensions` is now `mainThreadExtensions`: rename it\.$/,
      )
    })

    it("refuses a syntax error with the parser's message", () => {
      expect(() =>
        transformConfig('export default definePGliteServerConfig({ init: {', SERVER_FILE, 'server'),
      ).toThrow(/^\[nuxt-pglite\] \/app\/server\/pglite\.config\.ts:1:50: \S/)
    })
  })
})

function transform(
  code: string,
  target: ConfigTarget,
  env?: Parameters<typeof transformConfig>[3],
  file = target === 'server' ? SERVER_FILE : APP_FILE,
): string {
  return transformConfig(code, file, target, env).code
}

/** Removes the whitespace, which the transform leaves where it cuts. */
function squash(code: string): string {
  return code.replaceAll(/\s+/g, '')
}
