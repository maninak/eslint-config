import type { TypedFlatConfigItem } from '@antfu/eslint-config'
import type { ManinakOptions } from './options.js'
import { isMainThread } from 'node:worker_threads'
import antfu, { GLOB_TS, GLOB_TSX, GLOB_VUE } from '@antfu/eslint-config'
import { merge } from 'ts-deepmerge'
import { resolveCssBlocks } from './features/css.js'
import { buildFilenameCaseBlocks } from './features/filename-case.js'
import { resolveRequireJsdocBlocks } from './features/jsdoc.js'
import { getNuxtConfigs } from './features/nuxt.js'
import { buildSortImportsBlock } from './features/sort-imports.js'
import { resolveTailwindBlocks } from './features/tailwind.js'
import {
  findVueTypeAwareProblem,
  giveVueBlockATypeScriptProject,
  resolveTsconfigPaths,
  switchToLegacyProjectMode,
} from './features/type-aware.js'
import {
  dedupePluginRegistrations,
  dropRulesOfDisabledPlugins,
  dropUnsafeFixes,
  keepEarlierRulesOverNuxt,
  keepFunctionScopesOfSetupScripts,
  keepJavascriptBlocksOffCss,
  keepNeededTemplateDirectives,
  keepRefTypeMembersFromNoRefAsOperand,
  letSetupUsePlainScriptBelow,
  restoreUnicornRulesOnVue,
  warnOnFixableAntfuErrors,
} from './patch-antfu.js'
import buildPreset, { mergePrettierOptions } from './preset.js'
import { buildScriptGlobs, isInConsumerDeps, resolveDependencyVersion } from './utils.js'

export type { ManinakExtraOptions, ManinakOptions } from './options.js'

/**
 * Says when `.vue` files get another Prettier version than the rest, since the two can format
 * the same code differently. `eslint-plugin-prettier-vue` brings its own copy, which a
 * lockfile can hold back.
 */
function warnWhenPrettierVersionsDiffer(): void {
  const forVue = resolveDependencyVersion('eslint-plugin-prettier-vue', 'prettier')
  const forOthers = resolveDependencyVersion('eslint-plugin-prettier', 'prettier')
  if (isMainThread && forVue && forOthers && forVue !== forOthers) {
    console.warn(
      `[@maninak/eslint-config] .vue files are formatted by Prettier ${forVue} and all other ` +
        `files by ${forOthers}, so the two can disagree. Your lockfile holds two copies of ` +
        `Prettier. Run your package manager's \`dedupe\` command to keep one.`,
    )
  }
}

/**
 * Says that `maninak/no-nullish-comparison` cannot judge comparisons in this repo, since it
 * would otherwise pass them with no sign that anything was skipped.
 */
function warnWhenTypeInfoIsOff(
  configs: TypedFlatConfigItem[],
  tsconfigPaths: string[] | undefined,
): void {
  // ESLint workers load this config again, and a user's `off` for every file means they know
  const isOff = configs.some((block) => {
    const entry = block.rules?.['maninak/no-nullish-comparison']
    const severity = Array.isArray(entry) ? (entry[0] as unknown) : entry

    return !block.files && (severity === 'off' || severity === 0)
  })
  if (isMainThread && !isOff && !tsconfigPaths) {
    console.warn(
      `[@maninak/eslint-config] maninak/no-nullish-comparison skips null and undefined ` +
        `comparisons here, because type-aware linting is off ("typescript: false" was passed, ` +
        `or no typescript.tsconfigPath was given and either the lint root has no ` +
        `tsconfig.json or no package in the workspace declares "typescript"). It still checks ` +
        `\`!!x\`. Set the rule to "off" to silence this.`,
    )
  }
}

/**
 * Build the final ESLint flat config array using the maninak preset.
 *
 * Wraps antfu's factory with the maninak ruleset and, when the consumer has Nuxt
 * installed, the official Nuxt flat config. Type-aware rules activate automatically
 * when a `tsconfig.json` exists at cwd, or when an explicit `typescript.tsconfigPath`
 * is provided. `tsconfigPath` accepts a string or a string array (useful when some
 * tsconfigs use non-standard names that TypeScript's project service won't discover).
 *
 * @param options Same shape as antfu's options, extended with maninak-specific knobs (see
 *   {@link ManinakExtraOptions}). Common antfu keys: `typescript`, `vue`, `react`, `svelte`,
 *   `stylistic`, `ignores`. Maninak's defaults (e.g. `stylistic: false`, rule overrides)
 *   deep-merge with what you pass, and your values win on conflict.
 * @param userConfigs Additional flat-config items appended after maninak's
 *   blocks, so they override everything that came before.
 *
 * @example <caption>Minimal usage in `eslint.config.mjs`</caption>
 * ```ts
 * import maninak from '@maninak/eslint-config'
 *
 * export default maninak()
 * ```
 *
 * @example <caption>Multiple tsconfigs when non-standard names rule out auto-discovery</caption>
 * ```ts
 * export default maninak({
 *   typescript: {
 *     tsconfigPath: ['./tsconfig.json', './test/tsconfig.wdio.json'],
 *   },
 * })
 * ```
 *
 * @example <caption>Append a project-specific block that overrides a rule</caption>
 * ```ts
 * export default maninak(
 *   {},
 *   {
 *     files: ['src/legacy/**'],
 *     rules: { 'ts/no-explicit-any': 'off' },
 *   },
 * )
 * ```
 *
 * @example <caption>Opt in to JSDoc requirements for utility code</caption>
 * ```ts
 * export default maninak({
 *   requireJsdoc: true,
 * })
 * ```
 *
 * @example <caption>Enforce filename casing</caption>
 * ```ts
 * export default maninak({
 *   filenameCase: true,
 * })
 * ```
 *
 * @example <caption>Require JSDoc on your own directories, as errors</caption>
 * ```ts
 * export default maninak({
 *   requireJsdoc: {
 *     files: ['src/domain/**', 'src/services/**'],
 *     severity: 'error',
 *   },
 * })
 * ```
 */
export async function maninak(
  options: ManinakOptions = {},
  ...userConfigs: Parameters<typeof antfu>['1'][]
): Promise<TypedFlatConfigItem[]> {
  const {
    filenameCase = false,
    sortImports,
    requireJsdoc,
    requireJsdocInUtils = false,
    vueTypeAware = true,
    tailwind,
    css,
    prettier,
    ...antfuOptions
  } = options
  /*
   * Whether the consumer set `vueTypeAware: true` by name, which turns a tsconfig that misses
   * SFCs from a warning into a hard error.
   */
  const vueTypeAwareRequested = options.vueTypeAware === true
  // Nuxt projects usually declare `nuxt` alone, so it counts as Vue
  const vueEnabled = Boolean(
    antfuOptions.vue ?? (isInConsumerDeps('vue') || isInConsumerDeps('nuxt')),
  )
  const svelteEnabled = Boolean(antfuOptions.svelte ?? isInConsumerDeps('svelte'))
  const scriptGlobs = buildScriptGlobs({ vue: vueEnabled, svelte: svelteEnabled })
  const jsdocBlocks = resolveRequireJsdocBlocks(requireJsdoc ?? requireJsdocInUtils)
  const sortImportsBlocks = sortImports
    ? [buildSortImportsBlock(sortImports, scriptGlobs)]
    : []
  const filenameCaseBlocks =
    filenameCase === false
      ? []
      : buildFilenameCaseBlocks(filenameCase === true ? {} : filenameCase, vueEnabled)
  /*
   * Serial on purpose. The cost is module EVALUATION, which node runs synchronously once a
   * specifier resolves, so `Promise.all` overlaps nothing. Measured on a Vue + Tailwind + CSS
   * fixture, parallel came out at 885-1167ms against 895-911ms serial.
   */
  const tailwindBlocks = await resolveTailwindBlocks(tailwind, scriptGlobs)
  const prettierOptions = mergePrettierOptions(prettier)
  const cssBlocks = await resolveCssBlocks(css, prettierOptions.printWidth!)
  const [maninakOptions, ...maninakConfig] = await buildPreset({
    prettierOptions,
    vueEnabled,
    scriptGlobs,
  })
  const nuxtConfigs = vueEnabled && isInConsumerDeps('nuxt') ? await getNuxtConfigs() : []
  const frameworkDefaults = {
    vue: vueEnabled,
    svelte: svelteEnabled,
    react: isInConsumerDeps('react') || isInConsumerDeps('next'),
  }

  // `undefined` keeps the default, so it never wipes a preset option or a detected framework
  const baseOptions = merge.withOptions(
    { allowUndefinedOverrides: false },
    frameworkDefaults,
    maninakOptions,
    antfuOptions,
  )
  dropRulesOfDisabledPlugins(maninakConfig, baseOptions)
  const tsconfigPaths = resolveTsconfigPaths(antfuOptions.typescript)
  /*
   * Without Vue support antfu builds no `.vue` block, so the option is inapplicable and this
   * only warns. `typeAwarePaths` below requires `vueEnabled`, which keeps
   * `giveVueBlockATypeScriptProject` from throwing.
   */
  if (vueTypeAwareRequested && !vueEnabled) {
    console.warn(
      `[@maninak/eslint-config] vueTypeAware is on, but Vue support is off ("vue: false" ` +
        `was passed, or no "vue" or "nuxt" dependency was detected), so there are no .vue ` +
        `files to lint type-aware. The option is being ignored.`,
    )
  } else if (vueTypeAwareRequested && !tsconfigPaths) {
    console.warn(
      `[@maninak/eslint-config] vueTypeAware is on, but type-aware linting is off ` +
        `("typescript: false" was passed, or no typescript.tsconfigPath was given and either ` +
        `the lint root has no tsconfig.json or no package in the workspace declares ` +
        `"typescript"). The option is being ignored.`,
    )
  }
  /*
   * The tsconfigs SFC type-awareness would run against, or `undefined` when a precondition
   * rules it out. Carrying the paths themselves keeps them narrowed at their later uses.
   */
  const typeAwarePaths =
    vueTypeAware && vueEnabled && tsconfigPaths ? tsconfigPaths : undefined
  let typeAwareVue = Boolean(typeAwarePaths)
  if (typeAwarePaths) {
    const problem = await findVueTypeAwareProblem(typeAwarePaths)
    if (problem) {
      if (vueTypeAwareRequested) {
        throw new Error(`[@maninak/eslint-config] ${problem}`)
      }
      console.warn(
        `[@maninak/eslint-config] type-aware linting stops at the .vue boundary here: ` +
          `${problem} Pass vueTypeAware: false to silence this.`,
      )
      typeAwareVue = false
    }
  }
  const tsconfigOverride = tsconfigPaths
    ? {
        typescript: {
          tsconfigPath: tsconfigPaths[0],
          // antfu's default omits `.vue`, so the type-aware rules block never matches an SFC
          ...(typeAwareVue ? { filesTypeAware: [GLOB_TS, GLOB_TSX, GLOB_VUE] } : {}),
        },
      }
    : {}

  const resolvedOptions = merge(baseOptions, tsconfigOverride)
  const configs = await antfu(
    resolvedOptions,
    ...maninakConfig,
    ...jsdocBlocks,
    ...filenameCaseBlocks,
    ...tailwindBlocks,
    ...cssBlocks,
    ...sortImportsBlocks,
    ...nuxtConfigs,
    ...userConfigs,
  )

  warnWhenTypeInfoIsOff(configs, tsconfigPaths)

  dedupePluginRegistrations(configs)
  if (nuxtConfigs.length > 0) {
    keepEarlierRulesOverNuxt(configs)
  }
  // Before the unicorn mirror below, so the rules it copies onto `.vue` carry the new severity
  warnOnFixableAntfuErrors(configs, resolvedOptions)
  dropUnsafeFixes(configs)
  if (vueEnabled) {
    warnWhenPrettierVersionsDiffer()
    if (baseOptions.unicorn !== false) {
      restoreUnicornRulesOnVue(configs)
    }
    keepRefTypeMembersFromNoRefAsOperand(configs)
    keepNeededTemplateDirectives(configs)
    keepFunctionScopesOfSetupScripts(configs)
    letSetupUsePlainScriptBelow(configs)
  }
  if (cssBlocks.length > 0) {
    keepJavascriptBlocksOffCss(configs)
  }

  // Runs before the legacy switch below so both passes agree on which project mode is active
  if (typeAwareVue && typeAwarePaths) {
    giveVueBlockATypeScriptProject(configs, typeAwarePaths[0]!)
  }

  if (tsconfigPaths && tsconfigPaths.length > 1) {
    switchToLegacyProjectMode(configs, tsconfigPaths)
  }

  return configs
}
