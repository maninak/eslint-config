/* The preset's import ordering, and the `sortImports` option that splices groups into it. */

import type { TypedFlatConfigItem } from '@antfu/eslint-config'

/**
 * One entry in `perfectionist/sort-imports`'s `groups`: a group name, or a bundle of names
 * that sort together.
 */

export type ImportGroup = string | [string, ...string[]]

/** Severity for `perfectionist/sort-imports`, shared by the preset block and the builder. */
export const SORT_IMPORTS_SEVERITY = 'warn' as const

/**
 * The preset's `perfectionist/sort-imports` options, which {@link buildSortImportsBlock}
 * extends with a consumer's custom groups.
 */
export function buildSortImportsOptions(): {
  internalPattern: string[]
  groups: ImportGroup[]
  newlinesBetween: 'ignore'
  newlinesInside: 'ignore'
  order: 'asc'
  type: 'natural'
} {
  /*
   * A fresh object per call, nested bundles included, because one mutation of a shared literal
   * would follow into every `maninak()` result. The return annotation keeps the scalars
   * literal and each bundle a tuple, where inference widens them past the rule's signature.
   */
  return {
    internalPattern: ['^@/', '^~/'],
    groups: [
      'type-import',
      ['type-parent', 'type-sibling', 'type-index', 'type-internal'],
      'value-builtin',
      'value-external',
      'value-internal',
      ['value-parent', 'value-sibling', 'value-index'],
      'side-effect',
      'ts-equals-import',
      'unknown',
    ],
    newlinesBetween: 'ignore',
    newlinesInside: 'ignore',
    order: 'asc',
    type: 'natural',
  }
}

/**
 * A perfectionist custom import group, plus where it lands among the preset's groups.
 *
 * Every key other than `after` and `before` is passed through to
 * `perfectionist/sort-imports`'s own `customGroups`, so anything that rule accepts works here
 * (`elementNamePattern`, `modifiers`, `selector`, and the rest).
 */
export interface CustomImportGroup {
  [key: string]: unknown

  /** Name referenced in the ordering. Must not collide with a built-in group name. */
  groupName: string

  /** Place this group immediately after the named built-in group. */
  after?: string

  /** Place this group immediately before the named built-in group. */
  before?: string
}

/** Shape of the object form of the factory's `sortImports` option. */
export interface SortImportsOptions {
  /** Custom groups to splice into the preset's ordering. */
  customGroups?: CustomImportGroup[]

  /** Replaces the preset's `internalPattern` when given. */
  internalPattern?: string[]
}

/**
 * Returns the index in `groups` of the entry named `target`, looking inside nested arrays
 * (the preset bundles related groups, e.g. `['value-parent', 'value-sibling', ...]`).
 *
 * @returns the index, or `-1` when no entry carries that name.
 */
function findGroupIndex(groups: readonly ImportGroup[], target: string): number {
  return groups.findIndex((entry) =>
    Array.isArray(entry) ? entry.includes(target) : entry === target,
  )
}

/**
 * Builds the block that re-declares `perfectionist/sort-imports` with extra custom groups
 * spliced into the preset's ordering.
 *
 * Throws when a group's name collides with a preset group, or its `after`/`before` target
 * names no preset group.
 *
 * @param options Custom groups and their placement. See {@link SortImportsOptions}.
 * @param scriptGlobs The script files to sort imports in, from `buildScriptGlobs`.
 */
export function buildSortImportsBlock(
  options: SortImportsOptions,
  scriptGlobs: string[],
): TypedFlatConfigItem {
  const { customGroups = [], internalPattern } = options
  const base = buildSortImportsOptions()
  // `base` is this call's own object, so splicing into its groups touches nothing else
  const { groups } = base
  const passthrough: Record<string, unknown>[] = []

  for (const group of customGroups) {
    if (findGroupIndex(groups, group.groupName) !== -1) {
      throw new Error(
        `[@maninak/eslint-config] sortImports: custom group "${group.groupName}" collides ` +
          `with a group already in the ordering. Pick a name of your own; this option adds ` +
          `groups, it does not replace them.`,
      )
    }

    const { after, before, ...rest } = group
    const target = after ?? before
    if (typeof target === 'string') {
      const index = findGroupIndex(groups, target)
      if (index === -1) {
        throw new Error(
          `[@maninak/eslint-config] sortImports: custom group "${group.groupName}" asks to be ` +
            `placed ${typeof after === 'string' ? 'after' : 'before'} "${target}", which is not one ` +
            `of the preset's import groups.`,
        )
      }
      groups.splice(typeof after === 'string' ? index + 1 : index, 0, group.groupName)
    } else {
      // With no placement the group goes just before `unknown`, the catch-all that stays last
      const fallback = findGroupIndex(groups, 'unknown')
      groups.splice(fallback === -1 ? groups.length : fallback, 0, group.groupName)
    }
    passthrough.push(rest)
  }

  const ruleOptions = {
    ...base,
    ...(internalPattern ? { internalPattern } : {}),
    groups,
    ...(passthrough.length ? { customGroups: passthrough } : {}),
  }

  // The rules are cast, because a custom group's fields reach the plugin verbatim, typed
  // `unknown`, and cannot match its generated option type. The plugin validates them later.
  const sortImportsRules: Record<string, unknown> = {
    'perfectionist/sort-imports': [SORT_IMPORTS_SEVERITY, ruleOptions],
  }

  return {
    name: 'maninak/sort-imports',
    files: scriptGlobs,
    rules: sortImportsRules as TypedFlatConfigItem['rules'],
  }
}
