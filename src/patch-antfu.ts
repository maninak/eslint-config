/* In-place repairs to antfu's config array, for faults an appended block cannot fix. */

import type { TypedFlatConfigItem } from '@antfu/eslint-config'
import { GLOB_CSS, GLOB_VUE } from '@antfu/eslint-config'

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

/** Whether a flat-config rule entry is switched off, in any of the shapes ESLint accepts. */
function isRuleOff(entry: unknown): boolean {
  const severity = Array.isArray(entry) ? (entry as unknown[])[0] : entry
  return severity === 'off' || severity === 0
}
