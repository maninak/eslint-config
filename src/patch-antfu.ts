/*
 * In-place repairs to antfu's config array and the plugins it loads, for faults an appended
 * block cannot fix.
 */

import type { TypedFlatConfigItem } from '@antfu/eslint-config'
import type { ESLint, Linter, Rule, Scope } from 'eslint'
import type { Node } from 'estree'
import type tsModule from 'typescript'
import { defaultPluginRenaming, GLOB_CSS, GLOB_VUE, renameRules } from '@antfu/eslint-config'
import { builtinRules } from 'eslint/use-at-your-own-risk'
import { minimatch } from 'minimatch'
import { filterRuleReports } from './rules/filter-reports.js'
import { isTemplateDirectiveCheckOff } from './rules/no-unused-template-directive.js'

/**
 * Drops a plugin registration that would collide with one an earlier block already made under
 * the same key, keeping the rest of the offending block intact.
 *
 * The winning plugin then serves that prefix, so a rule it does not implement is deleted and
 * reported on stderr.
 */
export function dedupePluginRegistrations(configs: TypedFlatConfigItem[]): void {
  /*
   * Flat config throws `Cannot redefine plugin "x"` when two blocks register DISTINCT objects
   * under one key, as two installed versions of one plugin are. antfu and
   * `@nuxt/eslint-config` both register `ts` and `vue`, so an undeduped store kills every Nuxt
   * lint on its first file.
   */
  const winners = new Map<string, unknown>()
  const strippedPrefixes = new Set<string>()

  configs.forEach((block, index) => {
    let survivors: NonNullable<TypedFlatConfigItem['plugins']> | undefined

    for (const [key, plugin] of Object.entries(block.plugins ?? {})) {
      const winner = winners.get(key)
      if (winner === undefined) {
        winners.set(key, plugin)
        continue
      }
      if (winner !== plugin) {
        survivors ??= { ...block.plugins }
        delete survivors[key]
        strippedPrefixes.add(key)
      }
    }

    if (survivors) {
      // The block is replaced, never edited, because editing a module-level singleton (a
      // plugin's exported `configs.recommended`) would leak into every later `maninak()` run
      configs[index] = { ...block, plugins: survivors }
    }
  })

  if (strippedPrefixes.size === 0) {
    return
  }

  const dropped: string[] = []
  configs.forEach((block, index) => {
    let survivors: NonNullable<TypedFlatConfigItem['rules']> | undefined

    for (const [ruleName, entry] of Object.entries(block.rules ?? {})) {
      const separator = ruleName.indexOf('/')
      const prefix = separator === -1 ? '' : ruleName.slice(0, separator)
      if (!strippedPrefixes.has(prefix) || isRuleOff(entry)) {
        continue
      }
      const winner = winners.get(prefix) as { rules?: Record<string, unknown> } | undefined
      if (!winner?.rules?.[ruleName.slice(separator + 1)]) {
        survivors ??= { ...block.rules }
        delete survivors[ruleName]
        dropped.push(`${ruleName} (from block "${block.name ?? 'unnamed'}")`)
      }
    }

    if (survivors) {
      configs[index] = { ...block, rules: survivors }
    }
  })

  if (dropped.length > 0) {
    console.warn(
      `[@maninak/eslint-config] Two plugins were registered under the same key ` +
        `(${[...strippedPrefixes].join(', ')}); the first registration won. These rules are ` +
        `not implemented by it and were dropped:\n  ${dropped.join('\n  ')}`,
    )
  }
}

/**
 * Stops the JavaScript-shaped config blocks claiming `.css` files.
 *
 * Blocks that already scope themselves with `files` are left alone, and so is a bare
 * global-ignore entry, where adding to `ignores` would exclude CSS from the whole lint.
 */
export function keepJavascriptBlocksOffCss(configs: TypedFlatConfigItem[]): void {
  /*
   * A block with no `files` key applies to every linted file. That is harmless for JSON, YAML
   * and TOML, whose parsers yield an ESTree AST. CSS is a LANGUAGE whose `SourceCode` has no
   * `getAllComments`, so core JS rules throw while loading on it, and
   * `no-irregular-whitespace` alone takes down the lint of any CSS file.
   */
  for (const config of configs) {
    if (config.files) {
      continue
    }
    const keys = Object.keys(config).filter((key) => key !== 'name')
    if (keys.length === 1 && keys[0] === 'ignores') {
      continue
    }
    config.ignores = [...(config.ignores ?? []), GLOB_CSS]
  }
}

/**
 * antfu errors that stay errors although their rule declares a fix, each because a warning
 * would let a real problem through.
 */
const KEPT_ANTFU_ERRORS = new Set([
  // Fixes only `typeof` and literal comparisons, so most findings need a hand edit
  'eqeqeq',
  // A committed `.only` silently skips the rest of the suite, and the fix is off by default
  'test/no-only-tests',
  // Declares a fix but never applies one
  'test/no-identical-title',
  // A regex open to catastrophic backtracking, fixed only in the simplest shapes
  'regexp/no-super-linear-backtracking',
  // Fixes only when an option antfu leaves off is set, so it never fixes here
  'regexp/no-misleading-unicode-character',
  // The same, so `--fix` never removes the unused group
  'regexp/no-unused-capturing-group',
  // Fixes only a regex literal passed inline, and the unfixed case throws at runtime
  'regexp/no-missing-g-flag',
  // Only suggests for the common bug, a `nextTick()` neither awaited nor given a callback
  'vue/valid-next-tick',
])

/**
 * Name prefixes of the blocks the preset inherits, from antfu and, in a Nuxt project, from
 * `@nuxt/eslint-config`, whose blocks come after the preset's own.
 */
const INHERITED_BLOCK_PREFIXES = ['antfu/', 'nuxt/']

/** `id` under the plugin prefix antfu renames it to, as `@typescript-eslint/x` to `ts/x`. */
function renameLikeAntfu(id: string): string {
  return Object.keys(renameRules({ [id]: 'off' }, defaultPluginRenaming))[0] ?? id
}

/**
 * Rule ids an `overrides` option names with the entry it gives, per integration key such as
 * `typescript`.
 */
type OverriddenRuleIds = Map<string, Map<string, unknown>>

/**
 * The ids of every rule set under an `overrides` or `overridesTypeAware` key in `options`,
 * each also under the prefix antfu renames it to, grouped by the integration whose blocks
 * antfu writes them into: `typescript.overrides` under `typescript`, and antfu's legacy
 * top-level `overrides`, which nests rules per integration, under each nested key.
 */
function collectOverriddenRuleIds(options: unknown): OverriddenRuleIds {
  const ids: OverriddenRuleIds = new Map()
  function add(integration: string, id: string, entry: unknown): void {
    const entries = ids.get(integration) ?? new Map<string, unknown>()
    // Both spellings, since `autoRenamePlugins: false` keeps the original prefix
    entries.set(id, entry).set(renameLikeAntfu(id), entry)
    ids.set(integration, entries)
  }

  function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(typeof value === 'object' && value && !Array.isArray(value))
  }

  function walk(value: unknown, integration: string, depth: number): void {
    if (depth > 4 || !isRecord(value)) {
      return
    }

    for (const [key, nested] of Object.entries(value)) {
      if (key !== 'overrides' && key !== 'overridesTypeAware') {
        walk(nested, depth === 0 ? key : integration, depth + 1)
        continue
      }

      for (const [id, entry] of Object.entries(isRecord(nested) ? nested : {})) {
        if (depth === 0 && isRecord(entry)) {
          Object.entries(entry).forEach(([nestedId, nestedEntry]) =>
            add(id, nestedId, nestedEntry),
          )
        } else {
          add(depth === 0 ? '*' : integration, id, entry)
        }
      }
    }
  }
  walk(options, '*', 0)

  return ids
}

function isErrorEntry(entry: unknown): boolean {
  const severity: unknown = Array.isArray(entry) ? entry[0] : entry
  return severity === 'error' || severity === 2
}

/**
 * Whether an `overrides` option sets `id` for `block`. An integration's rules count only in
 * the antfu blocks named for it, as `antfu/typescript/rules`, so a rule silenced for
 * TypeScript still warns in `.js`. An override to `error` counts everywhere when one of those
 * blocks sets `id` with no `files`, as `javascript`'s, since it then reaches every file and a
 * later block, such as antfu's TypeScript one restating `no-var`, must not lower it. An
 * override to `warn` or `off` does not, so lowering that later block moves it toward the
 * user's value. They also count everywhere when no block carries the integration's name, so an
 * override is never lowered for want of a match.
 */
function isOverriddenFor(
  block: TypedFlatConfigItem,
  id: string,
  overridden: OverriddenRuleIds,
  configs: TypedFlatConfigItem[],
): boolean {
  return [...overridden].some(([integration, entries]) => {
    if (!entries.has(id)) {
      return false
    }
    const prefix = `antfu/${integration}/`
    const own = configs.filter((candidate) => candidate.name?.startsWith(prefix))

    return (
      integration === '*' ||
      Boolean(block.name?.startsWith(prefix)) ||
      own.length === 0 ||
      (isErrorEntry(entries.get(id)) &&
        own.some(
          (candidate) =>
            !Array.isArray(candidate.files) && candidate.rules?.[id] !== undefined,
        ))
    )
  })
}

/**
 * Turns every `error` that an antfu or Nuxt block sets on a rule with a fix into a `warn`,
 * because this preset warns where `--fix` corrects the finding and errs only where a person
 * must act. Leaves alone {@link KEPT_ANTFU_ERRORS}, every rule named in an `overrides` option
 * (the preset's or the user's) in the blocks antfu writes it into, and every block not
 * named in {@link INHERITED_BLOCK_PREFIXES}, so the user's own blocks keep the severity they
 * set.
 */
export function warnOnFixableAntfuErrors(
  configs: TypedFlatConfigItem[],
  options: unknown,
): void {
  const overridden = collectOverriddenRuleIds(options)
  const plugins = new Map<string, ESLint.Plugin>()
  configs.forEach((block) => {
    Object.entries(block.plugins ?? {}).forEach(([name, plugin]) => {
      if (!plugins.has(name)) {
        plugins.set(name, plugin as ESLint.Plugin)
      }
    })
  })

  function isFixable(id: string): boolean {
    const slash = id.lastIndexOf('/')
    const rule =
      slash === -1
        ? builtinRules.get(id)
        : plugins.get(id.slice(0, slash))?.rules?.[id.slice(slash + 1)]

    return Boolean(rule?.meta?.fixable)
  }

  configs.forEach((block, index) => {
    const isInherited = INHERITED_BLOCK_PREFIXES.some((prefix) =>
      block.name?.startsWith(prefix),
    )
    if (!isInherited || !block.rules) {
      return
    }
    let rules: typeof block.rules | undefined
    for (const [id, entry] of Object.entries(block.rules)) {
      const [severity, ...ruleOptions] = (Array.isArray(entry) ? entry : [entry]) as unknown[]
      if (
        (severity !== 'error' && severity !== 2) ||
        KEPT_ANTFU_ERRORS.has(id) ||
        isOverriddenFor(block, id, overridden, configs) ||
        !isFixable(id)
      ) {
        continue
      }
      rules ??= { ...block.rules }
      rules[id] = Array.isArray(entry) ? ['warn', ...ruleOptions] : 'warn'
    }
    if (rules) {
      configs[index] = { ...block, rules }
    }
  })
}

/** Whether `block` applies by file type alone, as Nuxt's general rule blocks do. */
function isScopedByFileTypeOnly(block: TypedFlatConfigItem): boolean {
  return (
    !Array.isArray(block.files) ||
    block.files.every((glob) => typeof glob === 'string' && glob.startsWith('**/*.'))
  )
}

/** One script file type each, under a folder no project convention claims. */
const SAMPLE_EXTENSIONS = ['js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx', 'vue']

function samplePath(extension: string): string {
  return `maninak-sample/file.${extension}`
}

/**
 * Whether `block` applies to `path`. A glob given as a nested array, which ESLint reads as
 * "all of these", counts as no match, so an unusual shape keeps Nuxt's rule.
 */
function appliesTo(block: TypedFlatConfigItem, path: string): boolean {
  function matches(globs: unknown[]): boolean {
    return globs.some(
      (glob) => typeof glob === 'string' && minimatch(path, glob, { dot: true }),
    )
  }
  const isIncluded = !Array.isArray(block.files) || matches(block.files)

  return isIncluded && !(Array.isArray(block.ignores) && matches(block.ignores))
}

/**
 * Keeps the rules of each Nuxt block that applies by file type alone only on the script file
 * types where no earlier block sets them, because those blocks restate ESLint's and
 * typescript-eslint's recommended sets after the preset and undid its choices, such as
 * turning `no-extra-boolean-cast` back on. A rule set earlier on every type the block covers
 * is dropped. One set earlier on some of them, such as `getter-return`, which antfu turns off
 * for TypeScript, moves to a block after it scoped to the rest, which names script types
 * only, so it no longer reaches a `.svelte` or `.astro` file. Nuxt's blocks scoped to its
 * folder conventions, such as `pages/`, keep every rule.
 */
export function keepEarlierRulesOverNuxt(configs: TypedFlatConfigItem[]): void {
  const typesSetting = new Map<string, Set<string>>()
  const result: TypedFlatConfigItem[] = []
  for (const block of configs) {
    result.push(block)
    const covered = SAMPLE_EXTENSIONS.filter((extension) =>
      appliesTo(block, samplePath(extension)),
    )
    if (!block.name?.startsWith('nuxt/')) {
      Object.keys(block.rules ?? {}).forEach((id) => {
        const types = typesSetting.get(id) ?? new Set()
        covered.forEach((extension) => types.add(extension))
        typesSetting.set(id, types)
      })
      continue
    }
    if (!block.rules || !isScopedByFileTypeOnly(block) || covered.length === 0) {
      continue
    }

    const kept: typeof block.rules = {}
    const moved = new Map<string, NonNullable<typeof block.rules>>()
    for (const [id, entry] of Object.entries(block.rules)) {
      const uncovered = covered.filter((extension) => !typesSetting.get(id)?.has(extension))
      if (uncovered.length === covered.length) {
        kept[id] = entry
      } else if (uncovered.length > 0) {
        const key = uncovered.join(',')
        moved.set(key, { ...moved.get(key), [id]: entry })
      }
    }
    result[result.length - 1] = { ...block, rules: kept }

    for (const [key, rules] of moved) {
      const extensions = key.split(',')
      result.push({
        name: `${block.name}/on-${extensions.join('-')}`,
        files: extensions.map((extension) => `**/*.${extension}`),
        ...(block.ignores ? { ignores: block.ignores } : {}),
        rules,
      })
    }
  }
  configs.splice(0, configs.length, ...result)
}

/** The antfu options that leave out a plugin, by the prefix of its rules. */
const PLUGIN_OPTIONS = ['node', 'perfectionist', 'test', 'unicorn'] as const

/**
 * Takes out of the preset's own `blocks` the rules of each plugin the user turned off, as
 * with `unicorn: false`, since ESLint stops at a rule whose plugin is not registered.
 */
export function dropRulesOfDisabledPlugins(
  blocks: TypedFlatConfigItem[],
  options: { [Option in (typeof PLUGIN_OPTIONS)[number]]?: unknown },
): void {
  const prefixes = PLUGIN_OPTIONS.filter((option) => options[option] === false)
  for (const block of blocks) {
    if (block.rules) {
      block.rules = Object.fromEntries(
        Object.entries(block.rules).filter(
          ([name]) => !prefixes.some((prefix) => name.startsWith(`${prefix}/`)),
        ),
      )
    }
  }
}

/** Name of the antfu block whose unicorn rules {@link restoreUnicornRulesOnVue} mirrors. */
const ANTFU_UNICORN_BLOCK_NAME = 'antfu/unicorn/rules'

/**
 * Re-applies antfu's unicorn rules to single-file components.
 *
 * The mirrored block is inserted directly after the source, so every later block,
 * `maninak/prettier-vue` above all, still overrides it. No-ops once antfu's own glob covers
 * `.vue`, and reports on stderr if the source block is gone, since a silent no-op is the
 * regression this exists to prevent.
 */
export function restoreUnicornRulesOnVue(configs: TypedFlatConfigItem[]): void {
  const index = configs.findIndex((block) => block.name === ANTFU_UNICORN_BLOCK_NAME)
  if (index === -1) {
    console.warn(
      `[@maninak/eslint-config] Expected an eslint config block named ` +
        `"${ANTFU_UNICORN_BLOCK_NAME}" to mirror onto .vue files, but found none. Vue files ` +
        `may be missing unicorn rules; this preset needs updating for the installed ` +
        `@antfu/eslint-config.`,
    )

    return
  }

  const source = configs[index]
  const sourceFiles = Array.isArray(source?.files) ? source.files : []
  const coversVue = sourceFiles.some(
    (glob) => typeof glob === 'string' && glob.includes('vue'),
  )
  if (coversVue || !source?.rules) {
    return
  }

  // antfu scopes the source block to `**/*.?([cm])[jt]s?(x)`, so without this mirror every
  // unicorn rule silently stops running on `.vue`, where a Vue app keeps most of its code
  configs.splice(index + 1, 0, {
    name: 'maninak/unicorn/vue',
    files: [GLOB_VUE],
    rules: { ...source.rules },
  })
}

/**
 * Whether `node` reads a member that its own type declares, as `.trigger()` on VueUse's
 * `computedWithControl` is, where `vue/no-ref-as-operand` asks for `.value` by mistake.
 */
function isMemberOfOwnType(node: Node | undefined, context: Rule.RuleContext): boolean {
  const parent = (node as Rule.Node | undefined)?.parent
  if (parent?.type !== 'MemberExpression' || parent.object !== node) {
    return false
  }
  const { property } = parent
  let name: unknown
  if (!parent.computed && property.type === 'Identifier') {
    name = property.name
  } else if (property.type === 'Literal') {
    name = property.value
  } else if (property.type === 'TemplateLiteral' && property.expressions.length === 0) {
    name = property.quasis[0]?.value.cooked
  }
  const { program, esTreeNodeToTSNodeMap: nodeMap } = (context.sourceCode.parserServices ??
    {}) as {
    program?: tsModule.Program | null
    esTreeNodeToTSNodeMap?: { get: (node: unknown) => tsModule.Node | undefined }
  }
  const tsNode = nodeMap?.get(node)
  if (typeof name !== 'string' || !program || !tsNode) {
    return false
  }
  const checker = program.getTypeChecker()
  const type = checker.getNonNullableType(checker.getTypeAtLocation(tsNode))

  // Not `getPropertyOfType`, which also finds `toString` and the rest of `Object.prototype`
  return checker.getPropertiesOfType(type).some((symbol) => symbol.name === name)
}

/**
 * The upstream rule a repaired rule wraps, so a second `maninak()` call never wraps it twice.
 */
// Global, so a config reloaded as a fresh module still sees a wrapper an earlier load made
const UNREPAIRED = Symbol.for('@maninak/eslint-config:unrepaired')

/** The upstream `rule` that `repaired` wraps, or `repaired` itself when it wraps none. */
export function getUnrepairedRule(repaired: Rule.RuleModule): Rule.RuleModule {
  return (repaired as { [UNREPAIRED]?: Rule.RuleModule })[UNREPAIRED] ?? repaired
}

/**
 * Makes the rule `name` of `plugin` run as what `repair` makes of it, once. The plugin stays
 * the same object, so a block of the user's that registers it too raises no
 * `Cannot redefine plugin`. That also changes the rule for any other config in the
 * process that loads the same plugin.
 */
function repairRule(
  plugin: ESLint.Plugin | undefined,
  name: string,
  repair: (rule: Rule.RuleModule) => Rule.RuleModule,
): void {
  const rule = plugin?.rules?.[name]
  if (!rule || getUnrepairedRule(rule) !== rule) {
    return
  }
  // The rule itself is edited, since typescript-eslint's `rules` holds only getters
  const upstream = { ...rule }
  Object.assign(rule, repair(upstream))
  Object.defineProperty(rule, UNREPAIRED, { value: upstream })
}

/**
 * Makes `vue/no-ref-as-operand` leave alone a member the ref's own type declares, because the
 * rule reports it and `--fix` writes `.value.trigger()`, which throws
 * (vuejs/eslint-plugin-vue#3240). Delete this once a test reports the installed plugin fixed.
 */
export function keepRefTypeMembersFromNoRefAsOperand(configs: TypedFlatConfigItem[]): void {
  const plugin = configs.find((block) => block.plugins?.['vue'])?.plugins?.['vue'] as
    ESLint.Plugin | undefined
  if (!plugin?.rules?.['no-ref-as-operand']) {
    console.warn(
      `[@maninak/eslint-config] Expected the "vue" plugin with its "no-ref-as-operand" rule, ` +
        `but found none, so a member a ref's type declares may be wrongly reported. This ` +
        `preset needs updating for the installed @antfu/eslint-config.`,
    )

    return
  }

  repairRule(plugin, 'no-ref-as-operand', (rule) =>
    filterRuleReports(rule, (context) => (descriptor) => {
      const { messageId, node } = descriptor as { messageId?: string; node?: Node }
      const isFalseReport =
        messageId === 'requireDotValueOfRef' && isMemberOfOwnType(node, context)

      return isFalseReport ? undefined : descriptor
    }),
  )
}

/**
 * The rules, by plugin, whose fix can change what code does, so they only report here.
 *
 * `prefer-array-some` writes `.some(fn)` for `.filter(fn).length > 0` whatever `fn` does, so
 * a callback that deletes stops at its first delete. It does the same for `!list.find(fn)`,
 * which also holds when the item found is `0` or `''`.
 *
 * `prefer-regex-test` writes `re.test(text)` for `text.match(re)`, but a shared `g` regex
 * remembers where `test` stopped, so the next call can miss.
 *
 * `prefer-string-starts-ends-with` writes `text.startsWith('a')` for `/^a/.test(text)`, which
 * throws on the `undefined` that `test` answers `false` for.
 */
const RULES_WITH_UNSAFE_FIX = {
  e18e: ['prefer-array-some', 'prefer-regex-test'],
  unicorn: ['prefer-string-starts-ends-with'],
}

/**
 * Takes the fix from each of {@link RULES_WITH_UNSAFE_FIX}, skipping a plugin the user turned
 * off, as with `e18e: false`.
 */
export function dropUnsafeFixes(configs: TypedFlatConfigItem[]): void {
  for (const [prefix, names] of Object.entries(RULES_WITH_UNSAFE_FIX)) {
    const plugin = configs.find((block) => block.plugins?.[prefix])?.plugins?.[prefix] as
      ESLint.Plugin | undefined
    names.forEach((name) => {
      repairRule(plugin, name, (rule) =>
        filterRuleReports(rule, () => (descriptor) => ({ ...descriptor, fix: null })),
      )
    })
  }
}

/**
 * Drops the reports of unused disable comments in a `<template>` from a file that
 * `maninak/no-unused-template-directive` did not run on, which its own comment explains.
 */
export function keepNeededTemplateDirectives(configs: TypedFlatConfigItem[]): void {
  const plugin = configs.find((block) => block.plugins?.['vue'])?.plugins?.['vue'] as
    ESLint.Plugin | undefined

  repairRule(plugin, 'comment-directive', (rule) =>
    filterRuleReports(rule, (context) => (descriptor) => {
      const { messageId } = descriptor as { messageId?: string }
      const isUnusedReport = messageId === 'unused' || messageId === 'unusedRule'

      return isUnusedReport && isTemplateDirectiveCheckOff(context) ? undefined : descriptor
    }),
  )
}

/**
 * Gives each scope whose parent is missing from `scopeManager` the nearest ancestor that is
 * not, so rules that walk down from the module scope find it.
 */
function reattachOrphanScopes(scopeManager: Scope.ScopeManager): void {
  const known = new Set(scopeManager.scopes)
  for (const scope of scopeManager.scopes) {
    let parent = scope.upper
    while (parent && !known.has(parent)) {
      parent = parent.upper
    }
    if (parent && parent !== scope.upper) {
      scope.upper = parent
      parent.childScopes.push(scope)
      parent.childScopes.sort((one, other) => one.block.range![0] - other.block.range![0])
    }
  }
}

/** The parsers {@link keepFunctionScopesOfSetupScripts} made, by the parser each wraps. */
const repairedVueParsers = new WeakMap<object, Linter.Parser>()

/**
 * Makes rules see inside the functions of a `<script setup>` that sits beside a plain
 * `<script>`. `vue-eslint-parser` drops the block it wraps the setup code in without handing
 * that block's function scopes to the module, so `ts/no-use-before-define`, unused variables
 * and others went silent in them. Does nothing once the parser keeps those scopes.
 */
export function keepFunctionScopesOfSetupScripts(configs: TypedFlatConfigItem[]): void {
  configs.forEach((block, index) => {
    const parser = block.languageOptions?.['parser'] as Linter.Parser | undefined
    if (
      !parser ||
      parser.meta?.name !== 'vue-eslint-parser' ||
      !('parseForESLint' in parser)
    ) {
      return
    }

    let repaired = repairedVueParsers.get(parser)
    if (!repaired) {
      repaired = {
        ...parser,
        parseForESLint(text: string, options?: unknown) {
          const result = parser.parseForESLint(text, options)
          if (result.scopeManager) {
            reattachOrphanScopes(result.scopeManager as Scope.ScopeManager)
          }

          return result
        },
      }
      repairedVueParsers.set(parser, repaired)
      repairedVueParsers.set(repaired, repaired)
    }
    // Replaced, never edited, since the block may be an object another package exports
    configs[index] = {
      ...block,
      languageOptions: { ...block.languageOptions, parser: repaired },
    }
  })
}

/**
 * Whether `node` sits in a `<script setup>` and names something the plain `<script>` declares.
 */
function isSetupReadOfPlainScript(node: Node | undefined, context: Rule.RuleContext): boolean {
  const { getDocumentFragment } = (context.sourceCode.parserServices ?? {}) as {
    getDocumentFragment?: () => VueDocumentFragment | null
  }
  const setupRange = getDocumentFragment?.()?.children.find(
    ({ name, startTag }) =>
      name === 'script' && startTag?.attributes.some(({ key }) => key.name === 'setup'),
  )?.range
  if (!node || !setupRange) {
    return false
  }
  // The scope of a `switch` or a class also holds its test or decorator, whose reference is
  // recorded one scope up
  let scope: Scope.Scope | null = context.sourceCode.getScope(node)
  let reference: Scope.Reference | undefined
  while (scope && !reference) {
    reference = scope.references.find(({ identifier }) => identifier === node)
    scope = scope.upper
  }
  const declaration = reference?.resolved?.defs[0]?.name as Node | undefined
  function isInSetup({ range }: Node): boolean {
    return range![0] >= setupRange![0] && range![1] <= setupRange![1]
  }

  return Boolean(declaration) && isInSetup(node) && !isInSetup(declaration!)
}

/** The part of `vue-eslint-parser`'s document that {@link isSetupReadOfPlainScript} reads. */
interface VueDocumentFragment {
  children: {
    name?: string
    range: [number, number]
    startTag?: { attributes: { key: { name: unknown } }[] }
  }[]
}

/**
 * Makes `ts/no-use-before-define` accept a `<script setup>` that uses what a plain `<script>`
 * below it declares, because Vue always runs the plain one first.
 */
export function letSetupUsePlainScriptBelow(configs: TypedFlatConfigItem[]): void {
  const plugin = configs.find((block) => block.plugins?.['ts'])?.plugins?.['ts'] as
    ESLint.Plugin | undefined

  repairRule(plugin, 'no-use-before-define', (rule) =>
    filterRuleReports(rule, (context) => (descriptor) => {
      const { node } = descriptor as { node?: Node }
      return isSetupReadOfPlainScript(node, context) ? undefined : descriptor
    }),
  )
}

/** Whether a flat-config rule entry is switched off, in any of the shapes ESLint accepts. */
function isRuleOff(entry: unknown): boolean {
  const severity = Array.isArray(entry) ? (entry as unknown[])[0] : entry
  return severity === 'off' || severity === 0
}
