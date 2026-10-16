/* Tailwind detection (the install and the theme) and the `better-tailwindcss` blocks. */

import type { TypedFlatConfigItem } from '@antfu/eslint-config'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import {
  findInstalledPackage,
  findProjectCssFiles,
  getWorkspacePackageDirs,
  interopDefault,
  isInConsumerDeps,
} from '../utils.js'

/*
 * Packages that mean the consumer writes Tailwind classes, even when `tailwindcss` itself is
 * never declared. `@nuxt/ui` v4 ships Tailwind-classed components on Tailwind v4, and the
 * `@tailwindcss/*` build plugins wire Tailwind v4 into vite or postcss.
 */

const TAILWIND_CARRIERS = [
  'tailwindcss',
  '@tailwindcss/vite',
  '@tailwindcss/postcss',
  '@nuxt/ui',
]

/** Whether anything in the consumer's workspace implies Tailwind classes are being written. */
export function isTailwindInConsumerDeps(): boolean {
  return TAILWIND_CARRIERS.some((name) => isInConsumerDeps(name))
}

/**
 * Walks up from `startDir` looking for an installed `tailwindcss`, mirroring the node_modules
 * search the plugin itself does. Returns the package directory, or `undefined` if there is
 * none the plugin could load.
 *
 * Declared deps are the wrong question here, because pnpm leaves a transitively-installed
 * Tailwind unlinked from any `node_modules` the consumer's cwd can see, so a project can
 * depend on Tailwind through `@nuxt/ui` and still have nothing here to find.
 */
export function findTailwindInstall(startDir: string): string | undefined {
  return findInstalledPackage('tailwindcss', startDir)
}

/** An installed Tailwind, and what the plugin needs in order to load the same one. */
export interface TailwindInstall {
  /** Directory of the installed `tailwindcss` package. */
  dir: string

  /**
   * What to hand the plugin as its `cwd`. Its resolver walks up from there, so this is the
   * consumer's own cwd whenever that works, and otherwise the package that carried Tailwind
   * in.
   */
  resolveFrom: string

  /** Major version read from the install, or `undefined` when it cannot be read. */
  major: number | undefined
}

const tailwindInstallCache = new Map<string, TailwindInstall | undefined>()

/**
 * Finds a Tailwind the plugin can actually load, including one the consumer never declared.
 *
 * When nothing resolves from the workspace, it looks again from each carrier package, since
 * pnpm installs a transitive Tailwind next to the carrier that pulled it in, unlinked from the
 * consumer's root. `resolveFrom` then points the plugin's `cwd` option at that carrier.
 */
export function resolveTailwindInstall(): TailwindInstall | undefined {
  const cacheKey = process.cwd()
  if (tailwindInstallCache.has(cacheKey)) {
    return tailwindInstallCache.get(cacheKey)
  }
  const found = findTailwindInstallUncached()
  tailwindInstallCache.set(cacheKey, found)

  return found
}

function findTailwindInstallUncached(): TailwindInstall | undefined {
  // A sub-package's dependency is installed into that package's `node_modules`, so a
  // workspace has to be searched package by package
  const searchRoots = [process.cwd(), ...getWorkspacePackageDirs()]

  for (const root of searchRoots) {
    const dir = findTailwindInstall(root)
    if (dir) {
      return { dir, resolveFrom: root, major: readInstalledMajor(dir) }
    }
  }

  for (const root of searchRoots) {
    // `tailwindcss` itself is skipped, since the loop above already answered it for every root
    for (const carrier of TAILWIND_CARRIERS.filter((name) => name !== 'tailwindcss')) {
      const carrierDir = findInstalledPackage(carrier, root)
      if (!carrierDir) {
        continue
      }

      /*
       * The carrier is REALPATH'd, because pnpm links carriers in from a central store and the
       * plugin's resolver climbs the literal path without resolving symlinks. Given the link
       * it finds nothing, and given the real path it finds Tailwind (both tried against that
       * resolver).
       */
      let resolveFrom: string
      try {
        resolveFrom = realpathSync(carrierDir)
      } catch {
        continue
      }

      const dir = findTailwindInstall(resolveFrom)
      if (dir) {
        return { dir, resolveFrom, major: readInstalledMajor(dir) }
      }
    }
  }

  return undefined
}

/** The major version of the package installed at `dir`, or `undefined` when unreadable. */
function readInstalledMajor(dir: string): number | undefined {
  try {
    const { version } = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
      version?: string
    }
    const major = Number.parseInt(version ?? '', 10)

    return Number.isNaN(major) ? undefined : major
  } catch {
    return undefined
  }
}

/** Filenames a Tailwind v3 theme can live in. */
export const TAILWIND_CONFIG_NAMES = [
  'tailwind.config.js',
  'tailwind.config.cjs',
  'tailwind.config.mjs',
  'tailwind.config.ts',
]

/*
 * The v4 entry point is the CSS file that pulls Tailwind in whole, with or without the
 * `source()`, `layer()` and `theme()` qualifiers v4 allows after the specifier. A partial
 * import (`@import "tailwindcss/utilities"`) deliberately does not match, because a file
 * taking one layer is not where the theme is defined.
 */
const IMPORTS_TAILWIND = /@import\s+(?:url\(\s*)?["']tailwindcss["']/

/** A project's Tailwind theme, as an absolute path in whichever form its major uses. */
export interface TailwindTheme {
  entryPoint?: string
  tailwindConfig?: string
}

/** What a scan for the project's theme turned up. */
export interface TailwindThemeDetection {
  /** The theme, when exactly one candidate was found. */
  theme?: TailwindTheme

  /** Every CSS file that imports Tailwind. Longer than one means the theme is ambiguous. */
  entryPoints: string[]
}

/**
 * Finds the project's Tailwind theme, a v3 config file with a known name at the root or the
 * one CSS file that imports Tailwind whole.
 *
 * Several such CSS files leave `theme` unset, because picking one would silently lint every
 * other app in the repo against the wrong theme. `major` decides which form to prefer when a
 * project carries both, e.g. a v4 codebase keeping a legacy `tailwind.config.js` around.
 */
export function detectTailwindTheme(major: number | undefined): TailwindThemeDetection {
  const root = process.cwd()
  const tailwindConfig = TAILWIND_CONFIG_NAMES.map((name) => path.join(root, name)).find(
    (candidate) => existsSync(candidate),
  )

  if (major === 3 && tailwindConfig) {
    return { theme: { tailwindConfig }, entryPoints: [] }
  }

  const entryPoints = findTailwindEntryPoints(root)
  if (entryPoints.length === 1) {
    return { theme: { entryPoint: entryPoints[0]! }, entryPoints }
  }
  if (entryPoints.length === 0 && tailwindConfig) {
    return { theme: { tailwindConfig }, entryPoints }
  }

  return { entryPoints }
}

/** Every CSS file under `root` that pulls Tailwind in whole, as absolute paths. */
export function findTailwindEntryPoints(root: string): string[] {
  /*
   * Deliberately NOT memoized, though two features ask. On a 600-stylesheet tree, caching came
   * out at 725-742ms against 719-738ms uncached. The file listing underneath IS cached.
   */
  return findProjectCssFiles(root).filter((file) => {
    try {
      return IMPORTS_TAILWIND.test(stripCssComments(readFileSync(file, 'utf8')))
    } catch {
      return false
    }
  })
}

/** Blanks comments, so a commented-out import does not read as the project's entry point. */
function stripCssComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '')
}

/**
 * Where the Tailwind rules should read your theme from. Give at most one, whichever matches
 * your Tailwind major. Given neither, the preset finds it.
 *
 * Nothing is ever guessed, because given no theme the plugin falls back to Tailwind's stock
 * theme, enforcing a class order the project never configured and calling every themed class
 * unknown. These options settle what detection reports it could not.
 */
export interface TailwindOptions {
  /**
   * Path to the Tailwind v4 CSS entry point that pulls Tailwind in, relative to the
   * consumer's cwd, e.g. `'apps/web/assets/css/main.css'` for a file starting
   * `@import "tailwindcss"`.
   */
  entryPoint?: string

  /**
   * Path to the Tailwind v3 `tailwind.config.js` that defines the theme, relative to the
   * consumer's cwd.
   */
  tailwindConfig?: string
}

/**
 * Why the Tailwind rules cannot run against `theme`, worded for the consumer, or `undefined`
 * when they can.
 *
 * It catches, before any rule runs, what the plugin would otherwise throw part-way through a
 * lint, with a stack trace about `enhanced-resolve` and no hint of what to change.
 */
export function findTailwindThemeProblem(theme: TailwindTheme): string | undefined {
  /*
   * The pairs are spelled out, because `Object.entries` falls back to an overload typing the
   * value as `any` on an interface with no index signature, quietly costing the type safety.
   */
  const given: [key: string, value: string | undefined][] = [
    ['entryPoint', theme.entryPoint],
    ['tailwindConfig', theme.tailwindConfig],
  ]

  for (const [key, value] of given) {
    if (value === undefined) {
      continue
    }
    const absolute = path.resolve(process.cwd(), value)
    if (!existsSync(absolute)) {
      return (
        `tailwind.${key} is "${value}", which does not exist (resolved to "${absolute}"). ` +
        `Point it at the file that defines your Tailwind theme, or pass "tailwind: false" to ` +
        `switch the Tailwind rules off.`
      )
    }
  }

  /*
   * Tailwind's own loader resolves a v4 entry point's `@import "tailwindcss"` relative to the
   * FILE, beyond the reach of the plugin's `cwd`. A Tailwind that only a dependency installed
   * then satisfies everything except that import, and the lint dies on it.
   */
  if (theme.entryPoint !== undefined) {
    const entryPoint = path.resolve(process.cwd(), theme.entryPoint)
    if (!findTailwindInstall(path.dirname(entryPoint))) {
      const shown = path.relative(process.cwd(), entryPoint)

      return (
        `"${shown}" imports Tailwind, but no "tailwindcss" can be resolved from the directory ` +
        `it lives in. Tailwind resolves that import relative to the file itself, so a copy ` +
        `carried in by another package (@nuxt/ui and friends) does not satisfy it however it ` +
        `is installed. Add "tailwindcss" to the devDependencies of the package that owns ` +
        `"${shown}", or pass "tailwind: false" to switch the Tailwind rules off.`
      )
    }
  }

  return undefined
}

/**
 * Builds the Tailwind CSS blocks, the plugin's `recommended` set plus the two rules this
 * preset switches off.
 *
 * @param options Where the project's Tailwind theme lives. See {@link TailwindOptions}.
 * @param install The Tailwind to lint against. See {@link resolveTailwindInstall}.
 * @param scriptGlobs The script files to check class names in, from `buildScriptGlobs`.
 */
async function buildTailwindBlocks(
  options: TailwindOptions,
  install: TailwindInstall,
  scriptGlobs: string[],
): Promise<TypedFlatConfigItem[]> {
  const { entryPoint, tailwindConfig } = options
  if (!entryPoint && !tailwindConfig) {
    throw new Error(
      `[@maninak/eslint-config] tailwind needs to know where your theme lives: pass ` +
        `"entryPoint" with your Tailwind v4 CSS entry point, or "tailwindConfig" with your ` +
        `Tailwind v3 config path. Pass "tailwind: false" to switch the rules off instead.`,
    )
  }

  const problem = findTailwindThemeProblem(options)
  if (problem) {
    throw new Error(`[@maninak/eslint-config] ${problem}`)
  }

  const settings: Record<string, string> = { cwd: install.resolveFrom }
  for (const [key, value] of Object.entries({ entryPoint, tailwindConfig })) {
    if (value !== undefined) {
      settings[key] = path.resolve(process.cwd(), value)
    }
  }

  /*
   * The plugin is imported lazily, so only a consumer with the Tailwind rules on pays the
   * ~93ms it costs to load. It loads after the checks above, so a bad path fails fast.
   */
  const pluginBetterTailwind = interopDefault(
    interopDefault(await import('eslint-plugin-better-tailwindcss')),
  )
  const recommended = pluginBetterTailwind.configs.recommended as TypedFlatConfigItem

  /*
   * The plugin's `recommended` set carries no `files`, so ESLint would apply it to every file
   * the preset lints, TOML, JSON and YAML included. Those hold no class strings, and running
   * seven rules over their ASTs is at best wasted work on every lint.
   */
  const files = scriptGlobs

  return [
    {
      ...recommended,
      name: 'maninak/tailwindcss',
      files,
      settings: { 'better-tailwindcss': settings },
    },
    {
      name: 'maninak/tailwindcss/overrides',
      files,
      rules: {
        // Rewrapping class strings is formatting, which prettier owns, and two fixers would
        // fight over one attribute
        'better-tailwindcss/enforce-consistent-line-wrapping': 'off',
        // A real project mixes Tailwind utilities with its own class names
        'better-tailwindcss/no-unknown-classes': 'off',
      },
    },
  ]
}

/**
 * The Tailwind blocks, or none plus a one-off explanation, since saying nothing would leave a
 * repo using Tailwind quietly unlinted.
 *
 * Rejects when an explicitly configured theme cannot be used, because the consumer asked for
 * these rules by name. A DETECTED theme only ever warns, so a repo that cannot support it
 * still lints.
 */
export async function resolveTailwindBlocks(
  option: false | TailwindOptions | undefined,
  scriptGlobs: string[],
): Promise<TypedFlatConfigItem[]> {
  if (option === false) {
    return []
  }

  const explicitTheme =
    option && (option.entryPoint ?? option.tailwindConfig) ? option : undefined
  if (!explicitTheme && !isTailwindInConsumerDeps()) {
    return []
  }

  const install = resolveTailwindInstall()
  if (!install) {
    const message =
      `[@maninak/eslint-config] the Tailwind rules need a "tailwindcss" they can load, and ` +
      `none could be resolved from "${process.cwd()}" nor from any installed package that ` +
      `carries one. The plugin reads your theme through the installed Tailwind, and given ` +
      `none it disables every rule, so the linting would silently not happen. Install your ` +
      `dependencies, or pass "tailwind: false" to switch the rules off.`
    if (explicitTheme) {
      throw new Error(message)
    }
    console.warn(message)

    return []
  }

  const { theme, entryPoints } = explicitTheme
    ? { entryPoints: [], theme: explicitTheme }
    : detectTailwindTheme(install.major)

  if (theme) {
    const problem = findTailwindThemeProblem(theme)
    if (!problem) {
      return await buildTailwindBlocks(theme, install, scriptGlobs)
    }
    if (explicitTheme) {
      throw new Error(`[@maninak/eslint-config] ${problem}`)
    }
    console.warn(
      `[@maninak/eslint-config] the Tailwind rules are off: ${problem} They would otherwise ` +
        `have come on by themselves, having found your theme.`,
    )

    return []
  }

  console.warn(
    entryPoints.length > 1
      ? `[@maninak/eslint-config] Tailwind CSS is in this workspace, but which file defines ` +
          `your theme is ambiguous, so the Tailwind rules are off: ${describeEntryPoints(entryPoints)} ` +
          `all import Tailwind. Linting every one of them against whichever was picked would ` +
          `enforce a class order the others never configured. Say which with ` +
          `tailwind: { entryPoint: './path/to/app.css' }, or pass tailwind: false to switch ` +
          `the rules off.`
      : `[@maninak/eslint-config] Tailwind CSS is in this workspace, but nothing defining ` +
          `your theme was found, so the Tailwind rules are off: no CSS file imports Tailwind ` +
          `and there is no tailwind.config.js at the root. Linting against Tailwind's stock ` +
          `theme would enforce a class order this project never configured. Pass ` +
          `tailwind: { entryPoint: './path/to/app.css' } on v4 or ` +
          `tailwind: { tailwindConfig: './tailwind.config.js' } on v3, or pass tailwind: false ` +
          `to switch the rules off.`,
  )

  return []
}

/** The ambiguous entry points, relative and capped, so the warning stays readable. */
function describeEntryPoints(entryPoints: string[]): string {
  const shown = entryPoints
    .slice(0, 5)
    .map((file) => `"${path.relative(process.cwd(), file)}"`)
  const rest = entryPoints.length - shown.length

  return rest > 0 ? `${shown.join(', ')} and ${rest} more` : shown.join(', ')
}
