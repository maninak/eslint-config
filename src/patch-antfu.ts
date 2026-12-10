/*
 * In-place repairs to antfu's config array and the plugins it loads, for faults an appended
 * block cannot fix.
 */

import type { TypedFlatConfigItem } from '@antfu/eslint-config'
import type { ESLint, Rule } from 'eslint'
import type { Node } from 'estree'
import type tsModule from 'typescript'
import { GLOB_CSS, GLOB_VUE } from '@antfu/eslint-config'
import { minimatch } from 'minimatch'
import { filterRuleReports } from './rules/filter-reports.js'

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
 * Makes `vue/no-ref-as-operand` leave alone a member the ref's own type declares, because the
 * rule reports it and `--fix` writes `.value.trigger()`, which throws
 * (vuejs/eslint-plugin-vue#3240). It replaces the rule inside antfu's own `vue` plugin object,
 * so a user block that registers the same `eslint-plugin-vue` passes the same object and
 * ESLint raises no `Cannot redefine plugin "vue"`. That also changes the rule for any other
 * config in the process that loads the same eslint-plugin-vue. Delete this once a test reports
 * the installed plugin fixed.
 */
export function keepRefTypeMembersFromNoRefAsOperand(configs: TypedFlatConfigItem[]): void {
  const plugin = configs.find((block) => block.plugins?.['vue'])?.plugins?.['vue'] as
    ESLint.Plugin | undefined
  const rule = plugin?.rules?.['no-ref-as-operand']
  if (!plugin?.rules || !rule) {
    console.warn(
      `[@maninak/eslint-config] Expected the "vue" plugin with its "no-ref-as-operand" rule, ` +
        `but found none, so a member a ref's type declares may be wrongly reported. This ` +
        `preset needs updating for the installed @antfu/eslint-config.`,
    )

    return
  }
  if (getUnrepairedRule(rule) !== rule) {
    return
  }

  const repaired = filterRuleReports(rule, (context) => (descriptor) => {
    const { messageId, node } = descriptor as { messageId?: string; node?: Node }
    const isFalseReport =
      messageId === 'requireDotValueOfRef' && isMemberOfOwnType(node, context)

    return isFalseReport ? undefined : descriptor
  })
  Object.defineProperty(repaired, UNREPAIRED, { value: rule })
  plugin.rules['no-ref-as-operand'] = repaired
}

/** Whether a flat-config rule entry is switched off, in any of the shapes ESLint accepts. */
function isRuleOff(entry: unknown): boolean {
  const severity = Array.isArray(entry) ? (entry as unknown[])[0] : entry
  return severity === 'off' || severity === 0
}
