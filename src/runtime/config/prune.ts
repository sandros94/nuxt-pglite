import MagicString from 'magic-string'
import type {
  BindingPattern,
  BindingRestElement,
  Directive,
  ExportDefaultDeclaration,
  ImportDeclarationSpecifier,
  ObjectExpression,
  Statement,
  VariableDeclarator,
} from 'oxc-parser'
import { ScopeTracker, isReferenceIdentifier, parseAndWalk, walk } from 'oxc-walker'

const OVERRIDE_KEYS = ['$development', '$production'] as const

/** The TypeScript nodes that hold runtime code. Every other `TS…` node is a type. */
const TS_VALUE_NODES = new Set([
  'TSAbstractAccessorProperty',
  'TSAbstractMethodDefinition',
  'TSAbstractPropertyDefinition',
  'TSAsExpression',
  'TSEmptyBodyFunctionExpression',
  'TSEnumBody',
  'TSEnumDeclaration',
  'TSEnumMember',
  'TSExportAssignment',
  'TSExternalModuleReference',
  'TSImportEqualsDeclaration',
  'TSInstantiationExpression',
  'TSModuleBlock',
  'TSModuleDeclaration',
  'TSNamespaceExportDeclaration',
  'TSNonNullExpression',
  'TSParameterProperty',
  'TSSatisfiesExpression',
  'TSTypeAssertion',
])

export type OverrideKey = (typeof OVERRIDE_KEYS)[number]

export interface Helper {
  /** The helper's name, where it comes from. */
  name: string
  /** The modules the file imports it from. Without them the helper is a global, called without an import. */
  sources?: readonly string[]
}

export interface MisplacedHelper {
  /** Every name the helper has or had, as a global or as the export a file imports. */
  names: readonly string[]
  /** What the helper holds, as it reads after "holds": "the server instance's config". */
  holds: string
  /** Where that config goes, as it reads after "move the config to". */
  home: string
}

export interface PruneOptions {
  /** The calls the default export may wrap the config in. The messages name the first one. */
  helpers: readonly [Helper, ...Helper[]]
  /** The names the first helper had in earlier versions, refused with the new one. */
  formerNames?: readonly string[]
  /** The helpers of other files, refused with where the config they hold goes. */
  misplaced?: readonly MisplacedHelper[]
  /** Decides each key of the config, and of the override that stays. Without it, every key stays. */
  keep?: (key: string) => boolean
  /** The override the build applies: the build drops the other one. Without it, both stay. */
  override?: OverrideKey
  /** Returns why a key of the config or of an override is refused, or `undefined` for a key they take. */
  refuse?: (key: string) => string | undefined
  /**
   * Leaves out every statement the kept keys do not use, the ones that run
   * when the file loads included. For a reader that takes some keys from a
   * file written for another reader, whose globals it may lack.
   */
  keysOnly?: boolean
}

export interface Pruned {
  code: string
  /** Its `sourcesContent` holds the file with what was dropped blanked out. */
  map: ReturnType<MagicString['generateMap']>
}

/**
 * Drops from a config file the keys its reader does not use, then the imports
 * and functions only those keys used. Everything else stays as written, the
 * statements that run when the file loads included, unless `keysOnly` is set.
 *
 * @throws {Error} When the default export is not an object literal, alone or
 * in the helper, or when its top level cannot be read key by key.
 */
export function pruneConfig(code: string, filename: string, options: PruneOptions): Pruned {
  const { helpers, formerNames = [], misplaced = [], keep = () => true, keysOnly = false } = options
  const [helper] = helpers
  const literalRule = `the default export must be \`${helper.name}({ … })\` with an object literal, so that a build can leave out the override it does not use`

  const fail = (message: string, at: number): never => {
    const lines = code.slice(0, at).split('\n')
    const column = (lines.at(-1)?.length ?? 0) + 1

    throw new Error(`[nuxt-pglite] ${filename}:${lines.length}:${column}: ${message}`)
  }

  const scope = new ScopeTracker({ preserveExitedScopes: true })
  const { program, errors } = parseAndWalk(code, filename, { scopeTracker: scope })
  scope.freeze()
  const [syntaxError] = errors
  if (syntaxError) {
    fail(syntaxError.message, syntaxError.labels[0]?.start ?? 0)
  }

  // 1. `bindings`: what declares each droppable top-level name, and `roots`: the statements that always stay.
  const bindings = new Map<string, Binding[]>()
  const roots: (TopLevel | Part)[] = []
  /** With `keysOnly`, the statements that declare nothing at the top level: nothing can reference them. */
  const effects: TopLevel[] = []
  let defaultExport: ExportDefaultDeclaration | undefined

  const bind = (name: string, binding: Binding) => {
    bindings.set(name, [...(bindings.get(name) ?? []), binding])
  }

  const { body } = program

  for (const statement of body) {
    if (statement.type === 'ImportDeclaration') {
      for (const specifier of statement.specifiers) {
        bind(specifier.local.name, { statement, part: specifier })
      }
      // An import without names is there for what it runs.
      if (statement.specifiers.length === 0 && !keysOnly) {
        roots.push(statement)
      }

      continue
    }

    if (statement.type === 'ExportDefaultDeclaration') {
      if (defaultExport) {
        fail('more than one default export: keep the one that holds the config', statement.start)
      }
      defaultExport = statement
      roots.push(statement)
      continue
    }

    const isDefaultByName =
      statement.type === 'ExportNamedDeclaration' &&
      statement.specifiers.some(({ exported }) => getName(exported) === 'default')
    if (isDefaultByName || statement.type === 'TSExportAssignment') {
      fail(literalRule, statement.start)
    }

    if (!keysOnly) {
      /**
       * Only what runs nothing when the file loads may leave: a function, by
       * declaration or as a variable's value. An export may have other readers.
       */
      if (statement.type === 'FunctionDeclaration' && statement.id) {
        bind(statement.id.name, { statement })
      } else if (statement.type === 'VariableDeclaration' && statement.declarations.every(isLazy)) {
        for (const declarator of statement.declarations) {
          for (const name of getPatternNames(declarator.id)) {
            bind(name, { statement, part: declarator })
          }
        }
      } else {
        roots.push(statement)
      }

      continue
    }

    const declaration =
      statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
    if (declaration?.type === 'VariableDeclaration') {
      for (const declarator of declaration.declarations) {
        for (const name of getPatternNames(declarator.id)) {
          bind(name, { statement, part: declarator })
        }
      }
    } else if (declaration && 'id' in declaration && declaration.id?.type === 'Identifier') {
      bind(declaration.id.name, { statement })
    } else if (!statement.type.endsWith('Declaration')) {
      effects.push(statement)
      // A `var` in a block belongs to the file's scope: the statement is what declares it.
      walk(statement, {
        enter(node) {
          if (node.type.includes('Function')) {
            this.skip()
          } else if (node.type === 'VariableDeclaration' && node.kind === 'var') {
            for (const name of node.declarations.flatMap(({ id }) => getPatternNames(id))) {
              bind(name, { statement })
            }
          }
        },
      })
    }
  }

  if (!defaultExport) {
    return fail(`no default export: the file must \`export default ${helper.name}({ … })\``, 0)
  }

  // 2. `edits`: what leaves the default export.
  const edits: Edit[] = []
  let exported = unwrap(defaultExport.declaration)

  if (exported.type === 'CallExpression') {
    const call = exported
    const [argument, ...rest] = call.arguments
    const name = call.callee.type === 'Identifier' ? call.callee.name : undefined
    const declared = (name !== undefined && bindings.get(name)) || []
    // `bindings` holds only what may leave: the file may declare the name another way.
    const local = name === undefined ? null : scope.getDeclaration(name)
    const isGlobal = declared.length === 0 && !local
    /** What each import of the callee names: an export, and its module. */
    const origins = declared.map(({ statement, part }) =>
      statement.type === 'ImportDeclaration' && part?.type === 'ImportSpecifier'
        ? { name: getName(part.imported), source: statement.source.value }
        : undefined,
    )
    const isHelper = helpers.some(({ name: known, sources }) =>
      sources
        ? origins.length > 0 &&
          origins.every((origin) => origin?.name === known && sources.includes(origin.source))
        : isGlobal && name === known,
    )

    const named = isHelper ? undefined : helpers.find((known) => known.name === name)
    if (named?.sources && isGlobal) {
      const [source] = named.sources
      return fail(
        `\`${named.name}\` is not imported: import it from \`${source}\`, or call \`${helper.name}\`, which needs no import`,
        call.start,
      )
    }
    if (named) {
      const [found] = declared
      const origin =
        found?.statement.type === 'ImportDeclaration'
          ? `imported from ${JSON.stringify(found.statement.source.value)}`
          : 'declared in this file'
      const provided = named.sources ? `\`${named.sources[0]}\` exports` : '`nuxt-pglite` provides'
      const statement = body.find(
        ({ start, end }) => local && start <= local.start && local.start < end,
      )

      return fail(
        `\`${named.name}\` is ${origin}: use the one ${provided}, which returns the config as it is`,
        (found?.statement ?? statement ?? call).start,
      )
    }
    if (!isHelper && name !== undefined && formerNames.includes(name)) {
      return fail(`\`${name}\` is now \`${helper.name}\`: rename it`, call.start)
    }

    /** The callee's name where it comes from: its own for a global, the export's for an import. */
    const original = isGlobal ? name : origins.every(Boolean) ? origins[0]?.name : undefined
    const elsewhere = misplaced.find(
      ({ names }) => !isHelper && original !== undefined && names.includes(original),
    )
    if (elsewhere) {
      return fail(
        `\`${original}\` holds ${elsewhere.holds}, and this file is not it: move the config to ${elsewhere.home}`,
        call.start,
      )
    }
    if (!isHelper) {
      return fail(
        `the default export must be the config, alone or in \`${helper.name}({ … })\`: another call could add an override to it`,
        call.start,
      )
    }
    if (!argument || argument.type === 'SpreadElement' || rest.length > 0) {
      return fail(`\`${helper.name}()\` takes the config alone, an object literal`, call.start)
    }

    // The helper returns its argument: without the call, the file needs no global.
    edits.push(
      { start: call.start, end: argument.start, text: '(' },
      { start: argument.end, end: call.end, text: ')' },
    )
    exported = unwrap(argument)
  }

  if (exported.type !== 'ObjectExpression') {
    return fail(literalRule, exported.start)
  }

  const dropped = exported.properties.map((property) => {
    const key = property.type === 'Property' ? getKey(property) : undefined
    if (property.type !== 'Property' || key === undefined) {
      return fail(
        'the top level of the config takes plain keys only (no spread, no computed key): either could carry an override',
        property.start,
      )
    }
    const refusal = options.refuse?.(key)
    if (refusal) {
      return fail(refusal, property.start)
    }
    if (!isOverrideKey(key)) {
      return !keep(key)
    }

    // Checked in the override a build drops too: the other build applies it.
    const value = unwrap(property.value)
    const literal = value.type === 'ObjectExpression' ? value : undefined
    for (const inner of literal?.properties ?? []) {
      const innerKey = inner.type === 'Property' ? getKey(inner) : undefined
      if (innerKey === undefined) {
        continue
      }
      if (isOverrideKey(innerKey)) {
        return fail(
          `\`${innerKey}\` is inside \`${key}\`: an override takes no override of its own`,
          inner.start,
        )
      }
      const innerRefusal = options.refuse?.(innerKey)
      if (innerRefusal) {
        return fail(innerRefusal, inner.start)
      }
    }

    if (options.override && key !== options.override) {
      return true
    }
    if (literal) {
      edits.push(...dropProperties(literal, keep))
    }

    return false
  })
  edits.push(...dropListItems(exported.properties, dropped, exported.start + 1, exported.end - 1))
  const isEdited = (at: number) => edits.some(({ start, end }) => at >= start && at < end)

  // 3. `references`: where the code that runs names a droppable binding.
  const references: { at: number; name: string }[] = []
  let typeDepth = 0

  walk(program, {
    scopeTracker: scope,
    enter(node, parent) {
      if (isTypeNode(node)) {
        typeDepth++
      }
      // A type is erased before the code runs: what it names is not needed.
      if (typeDepth > 0 || (node.type !== 'Identifier' && node.type !== 'JSXIdentifier')) {
        return
      }
      if (!isReferenceIdentifier(node, parent, { mode: 'value' })) {
        return
      }

      const declaration = scope.getDeclaration(node.name)
      // Declared in an inner scope: it shadows the top-level binding.
      if (declaration && declaration.scope !== '') {
        return
      }
      if (bindings.has(node.name)) {
        references.push({ at: node.start, name: node.name })
      }
    },
    leave(node) {
      if (isTypeNode(node)) {
        typeDepth--
      }
    },
  })

  // 4. `kept`: the import specifiers and functions the roots reach.
  const kept = new Set<TopLevel | Part>(roots)

  const keepReferenced = ({ start, end }: Span) => {
    for (const { at, name } of references) {
      if (at < start || at >= end || isEdited(at)) {
        continue
      }
      for (const { statement, part } of bindings.get(name) ?? []) {
        const declared = part ?? statement
        if (kept.has(declared)) {
          continue
        }
        kept.add(declared)
        kept.add(statement)
        keepReferenced(declared)
      }
    }
  }

  // A binding nothing names never served the config, so it stays as written.
  for (const [name, declarations] of keysOnly ? [] : bindings) {
    for (const { statement, part } of declarations) {
      const declared = part ?? statement
      const isNamed = references.some(
        (reference) =>
          reference.name === name &&
          (reference.at < declared.start || reference.at >= declared.end),
      )
      if (!isNamed) {
        kept.add(declared)
        kept.add(statement)
        roots.push(declared)
      }
    }
  }

  for (const root of roots) {
    keepReferenced(root)
  }

  // Leaving out a statement would silently lose what it does to a binding that stays.
  for (const statement of effects) {
    // One that declares a `var` the keys use stays whole.
    if (kept.has(statement)) {
      continue
    }

    const lost = references.find(
      ({ at, name }) =>
        at >= statement.start &&
        at < statement.end &&
        bindings.get(name)?.some((binding) => kept.has(binding.part ?? binding.statement)),
    )
    if (lost) {
      fail(
        `this statement names \`${lost.name}\`, which \`extensions\` uses, and is not a declaration: the worker loads only the imports and declarations \`extensions\` uses, so give \`${lost.name}\` its value where it is declared`,
        statement.start,
      )
    }
  }

  // 5. The output, and `removed`: every range of the file it leaves out.
  const output = new MagicString(code)
  const removed: Span[] = []
  /**
   * Whether the last statement that stays has no `;` of its own: the one
   * after it may have been what ended it.
   */
  let isOpen = false

  for (const [index, statement] of body.entries()) {
    if (!kept.has(statement)) {
      // From the previous statement, so the comments above this one leave with it.
      const start = body[index - 1]?.end ?? 0
      const end = index === body.length - 1 ? code.length : statement.end
      if (isOpen) {
        output.overwrite(start, end, ';')
        isOpen = false
      } else {
        output.remove(start, end)
      }
      removed.push({ start, end })
      continue
    }

    isOpen = code[statement.end - 1] !== ';'

    if (statement.type === 'ImportDeclaration') {
      const specifiers = statement.specifiers.filter((specifier) => kept.has(specifier))
      if (specifiers.length === statement.specifiers.length) {
        continue
      }

      /**
       * Under `verbatimModuleSyntax`, an import left with inline types alone
       * still loads its module. As a type import, it loads nothing.
       */
      const isTypeOnly = specifiers.every(
        (specifier) => specifier.type === 'ImportSpecifier' && specifier.importKind === 'type',
      )

      const parts: string[] = []
      const named: string[] = []
      for (const specifier of specifiers) {
        if (specifier.type === 'ImportDefaultSpecifier') {
          parts.push(specifier.local.name)
        } else if (specifier.type === 'ImportNamespaceSpecifier') {
          parts.push(`* as ${specifier.local.name}`)
        } else {
          const text = code.slice(specifier.start, specifier.end)
          named.push(isTypeOnly ? text.replace(/^type\s+/, '') : text)
        }
      }
      if (named.length) {
        parts.push(`{ ${named.join(', ')} }`)
      }
      const kind = statement.importKind === 'type' || isTypeOnly ? 'type ' : ''
      const attributes = code.slice(statement.source.end, statement.end)
      output.overwrite(
        statement.start,
        statement.end,
        `import ${kind}${parts.join(', ')} from ${JSON.stringify(statement.source.value)}${attributes}`,
      )
      removed.push(...statement.specifiers.filter((specifier) => !kept.has(specifier)))
      continue
    }

    const declaration =
      statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement
    if (declaration?.type === 'VariableDeclaration' && !roots.includes(statement)) {
      const { declarations } = declaration
      edits.push(
        ...dropListItems(
          declarations,
          declarations.map((declarator) => !kept.has(declarator)),
          declarations[0]?.start ?? declaration.start,
          declarations.at(-1)?.end ?? declaration.end,
        ),
      )
    }
  }

  for (const { start, end, text } of edits) {
    if (text === undefined) {
      output.remove(start, end)
    } else {
      output.overwrite(start, end, text)
    }
  }
  removed.push(...edits)

  // Without content of its own, a bundler reads the whole file into the map it serves.
  const map = output.generateMap({ hires: true, source: filename })
  let visible = code
  for (const { start, end } of removed) {
    const blank = visible.slice(start, end).replaceAll(/[^\n]/g, ' ')
    visible = visible.slice(0, start) + blank + visible.slice(end)
  }
  map.sourcesContent = [visible]

  return { code: output.toString(), map }
}

// #region internal

type TopLevel = Directive | Statement

/** The part of a statement that declares a name, kept or dropped on its own. */
type Part = ImportDeclarationSpecifier | VariableDeclarator

interface Binding {
  statement: TopLevel
  /** Without one, the statement declares the name as a whole. */
  part?: Part
}

interface Span {
  start: number
  end: number
}

interface Edit extends Span {
  /** What takes the range's place. Without it, the range is removed. */
  text?: string
}

type Exported = ExportDefaultDeclaration['declaration']

type Property = Extract<ObjectExpression['properties'][number], { type: 'Property' }>

function isOverrideKey(key: string): key is OverrideKey {
  return OVERRIDE_KEYS.some((name) => name === key)
}

/** A declarator whose value runs nothing until it is called. */
function isLazy({ init }: VariableDeclarator): boolean {
  const value = init && unwrap(init)

  return value?.type === 'ArrowFunctionExpression' || value?.type === 'FunctionExpression'
}

function isTypeNode(node: { type: string }): boolean {
  return node.type.startsWith('TS') && !TS_VALUE_NODES.has(node.type)
}

/** The expression inside the wrappers TypeScript puts around one. */
function unwrap(node: Exported): Exported {
  let inner = node
  while (
    inner.type === 'TSSatisfiesExpression' ||
    inner.type === 'TSAsExpression' ||
    inner.type === 'TSNonNullExpression' ||
    inner.type === 'TSTypeAssertion' ||
    inner.type === 'ParenthesizedExpression'
  ) {
    inner = inner.expression
  }

  return inner
}

function getName(name: { type: string; name?: string; value?: unknown }): string {
  return name.name ?? String(name.value)
}

/** `undefined` for a computed or non-literal key. */
function getKey(property: Property): string | undefined {
  if (property.computed) {
    return undefined
  }
  const { key } = property
  if (key.type === 'Identifier') {
    return key.name
  }

  return key.type === 'Literal' ? String(key.value) : undefined
}

function getPatternNames(pattern: BindingPattern | BindingRestElement | null): string[] {
  switch (pattern?.type) {
    case 'Identifier':
      return [pattern.name]
    case 'ObjectPattern':
      return pattern.properties.flatMap((property) =>
        getPatternNames(property.type === 'RestElement' ? property : property.value),
      )
    case 'ArrayPattern':
      return pattern.elements.flatMap((element) => getPatternNames(element))
    case 'RestElement':
      return getPatternNames(pattern.argument)
    case 'AssignmentPattern':
      return getPatternNames(pattern.left)
    default:
      return []
  }
}

/** The edits that remove from an override the keys `keep` refuses. A spread or a computed key cannot be decided: it stays. */
function dropProperties(literal: ObjectExpression, keep: (key: string) => boolean): Edit[] {
  const dropped = literal.properties.map((property) => {
    const key = property.type === 'Property' ? getKey(property) : undefined

    return key !== undefined && !keep(key)
  })

  return dropListItems(literal.properties, dropped, literal.start + 1, literal.end - 1)
}

/**
 * The edits that remove the dropped items of a comma-separated list between
 * `start` and `end`, with the commas and comments around them.
 */
function dropListItems(items: Span[], dropped: boolean[], start: number, end: number): Edit[] {
  const edits: Edit[] = []

  for (let first = 0; first < items.length; first++) {
    if (!dropped[first]) {
      continue
    }
    let last = first
    while (dropped[last + 1]) {
      last++
    }

    const previous = items[first - 1]
    const next = items[last + 1]
    edits.push(
      previous && next
        ? { start: previous.end, end: next.start, text: ', ' }
        : { start: previous?.end ?? start, end: next?.start ?? end },
    )
    first = last
  }

  return edits
}

// #endregion
