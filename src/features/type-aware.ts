/* The tsconfig behind type-aware linting, its reach into `.vue`, and the antfu block fixes. */

import type { OptionsTypescript, TypedFlatConfigItem } from '@antfu/eslint-config'
import path from 'node:path'
import { glob } from 'tinyglobby'
import { hasConsumerTsconfig, isInConsumerDeps } from '../utils.js'

/**
 * The `typescript` option, widened from antfu's so `tsconfigPath` may name several tsconfigs.
 * antfu accepts one string because it feeds it into `projectService.defaultProject`, and an
 * array is what {@link switchToLegacyProjectMode} exists to honour.
 */
export type TypescriptOption =
  boolean | (Omit<OptionsTypescript, 'tsconfigPath'> & { tsconfigPath?: string | string[] })

/**
 * Returns the final list of tsconfig paths to drive type-aware linting, or `undefined` if
 * type-aware linting should stay off.
 *
 * Resolution order:
 * 1. `typescript: false` returns `undefined`.
 * 2. An explicit `typescript.tsconfigPath` (string or string[]) is used as given.
 * 3. Otherwise a `tsconfig.json` at cwd plus `typescript` in the consumer's deps activates
 *    type-aware linting silently.
 */
export function resolveTsconfigPaths(
  typescriptOption: TypescriptOption | undefined,
): string[] | undefined {
  if (typescriptOption === false) {
    return undefined
  }
  const tsObject = typeof typescriptOption === 'object' ? typescriptOption : {}
  const explicit = tsObject.tsconfigPath

  if (Array.isArray(explicit)) {
    const paths = explicit.filter((item): item is string => item.length > 0)
    return paths.length > 0 ? paths : undefined
  }
  if (typeof explicit === 'string' && explicit.length > 0) {
    return [explicit]
  }

  return isInConsumerDeps('typescript') && hasConsumerTsconfig()
    ? ['./tsconfig.json']
    : undefined
}

/**
 * Swaps the type-aware parser blocks in `configs` over to legacy `parserOptions.project`, in
 * place, so they carry every tsconfig. antfu forwards `tsconfigPath` into
 * `projectService.defaultProject`, which accepts a single string.
 */
export function switchToLegacyProjectMode(
  configs: TypedFlatConfigItem[],
  tsconfigPaths: string[],
): void {
  for (const block of configs) {
    const parserOptions = block.languageOptions?.['parserOptions'] as
      { projectService?: unknown; project?: unknown } | undefined
    if (parserOptions && 'projectService' in parserOptions) {
      delete parserOptions.projectService
      parserOptions.project = tsconfigPaths
    }
  }
}

/** The tsconfigs being judged, worded for a message that may name one or several. */
function describePaths(tsconfigPaths: string[]): string {
  const quoted = tsconfigPaths.map((tsconfigPath) => `"${tsconfigPath}"`)
  return quoted.length === 1 ? quoted[0]! : `none of ${quoted.join(', ')}`
}

/**
 * Why type-aware linting cannot reach this project's SFCs, worded for the consumer, or
 * `undefined` when it can.
 *
 * A tsconfig whose `include` misses SFCs makes each one fail to parse with "was not found by
 * the project service", and no hint of the cause. Nuxt's generated `.nuxt/tsconfig.json`
 * covers `.vue`, and a hand-rolled one frequently does not.
 *
 * Also returns `undefined` when the project has no SFCs, when a tsconfig cannot be read, and,
 * after a warning, when `typescript` cannot be imported.
 */
export async function findVueTypeAwareProblem(
  tsconfigPaths: string[],
): Promise<string | undefined> {
  let loaded
  try {
    loaded = (await import('typescript')).default
  } catch (error) {
    console.warn(
      `[@maninak/eslint-config] "typescript" could not be imported, so whether ` +
        `${describePaths(tsconfigPaths)} covers .vue files could not be checked. Type-aware ` +
        `linting of SFCs is being left on; if every SFC reports "was not found by the ` +
        `project service", that is why.`,
      error,
    )

    return undefined
  }
  // Re-bound as a const so the narrowed module type survives into the closure below, where a
  // `let` widens back to `any`
  const typescript = loaded

  /*
   * ANY of the resolved tsconfigs covering `.vue` is enough, because a multi-config consumer
   * gets every one of them handed to the parser by {@link switchToLegacyProjectMode}.
   */
  for (const tsconfigPath of tsconfigPaths) {
    const absolute = path.resolve(process.cwd(), tsconfigPath)
    // The arrow keeps `this`, which `sys.readFile` would lose if passed bare as a method
    const configFile = typescript.readConfigFile(absolute, (file) =>
      typescript.sys.readFile(file),
    )
    if (configFile.error) {
      return undefined // Let ESLint report an unreadable tsconfig in its own words
    }

    // TypeScript itself resolves `include`, with typescript-eslint's `.vue` registration,
    // because its entries name directories as often as globs
    const parsed = typescript.parseJsonConfigFileContent(
      configFile.config,
      typescript.sys,
      path.dirname(absolute),
      undefined,
      absolute,
      undefined,
      [
        {
          extension: '.vue',
          isMixedContent: true,
          scriptKind: typescript.ScriptKind.Deferred,
        },
      ],
    )
    if (parsed.fileNames.some((file) => file.endsWith('.vue'))) {
      return undefined
    }
  }

  // Only now is a filesystem sweep worth its cost, and only to tell "misconfigured" apart
  // from "no SFCs yet"
  const sfcs = await glob(['**/*.vue'], {
    cwd: process.cwd(),
    ignore: ['**/node_modules/**', '**/dist/**', '**/.nuxt/**', '**/.output/**'],
  })
  if (sfcs.length === 0) {
    return undefined
  }

  return (
    `${describePaths(tsconfigPaths)} does not include any of the ${sfcs.length} .vue files ` +
    `in this project, so each one would report "was not found by the project service" ` +
    `instead of linting. Add "**/*.vue" to that tsconfig's "include", or point ` +
    `typescript.tsconfigPath at one that covers SFCs (Nuxt generates .nuxt/tsconfig.json).`
  )
}

/** Name of the antfu block that parses `.vue`, which needs a project to resolve types. */
const ANTFU_VUE_BLOCK_NAME = 'antfu/vue/rules'

/**
 * Points the Vue block's inner TypeScript parser at the consumer's tsconfig, in the shape
 * antfu builds for its own type-aware parser so both resolve the same program.
 *
 * Throws when the block is missing, on the default path too, because `.vue` files would
 * otherwise skip every type-aware rule silently.
 */
export function giveVueBlockATypeScriptProject(
  configs: TypedFlatConfigItem[],
  tsconfigPath: string,
): void {
  const block = configs.find((item) => item.name === ANTFU_VUE_BLOCK_NAME)
  const parserOptions = block?.languageOptions?.['parserOptions'] as
    Record<string, unknown> | undefined

  if (!parserOptions) {
    throw new Error(
      `[@maninak/eslint-config] vueTypeAware is on, but no "${ANTFU_VUE_BLOCK_NAME}" block ` +
        `with a parser was found, so .vue files would silently keep skipping every ` +
        `type-aware rule. Check that vue support is enabled and that the installed ` +
        `@antfu/eslint-config still ships that block.`,
    )
  }

  // antfu sets neither `projectService` nor `project` here, so without this typescript-eslint
  // bails on every type-aware rule an SFC matches ("you have used a rule which requires...")
  parserOptions['projectService'] = {
    allowDefaultProject: ['./*.js'],
    defaultProject: tsconfigPath,
  }
  parserOptions['tsconfigRootDir'] = process.cwd()
}
