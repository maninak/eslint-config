import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { GLOB_SRC, GLOB_SVELTE, GLOB_VUE } from '@antfu/eslint-config'
import { globSync } from 'tinyglobby'
import { parse as parseYaml } from 'yaml'

interface PackageJsonDeps {
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  workspaces?: string[] | { packages?: string[] }
}

function readPackageJsonAt(dir: string): PackageJsonDeps | undefined {
  const file = path.join(dir, 'package.json')
  if (!existsSync(file)) {
    return undefined
  }

  try {
    // npm accepts a UTF-8 byte-order mark, which `JSON.parse` rejects
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as PackageJsonDeps
  } catch (error) {
    console.warn(
      `[@maninak/eslint-config] ${file} could not be parsed, so the preset ignores what it ` +
        `declares when choosing which rules to turn on (frameworks, Tailwind, type-aware ` +
        `linting):`,
      error,
    )

    return undefined
  }
}

/**
 * The workspace package globs a monorepo declares, read from `pnpm-workspace.yaml`
 * (`packages`) or, failing that, the root `package.json` `workspaces` field (array or
 * `{ packages }`). A `pnpm-workspace.yaml` that carries only other settings (e.g.
 * `allowBuilds`) yields no globs, which leaves a single-package consumer root-only.
 */
function getWorkspaceGlobs(root: string, rootPkg: PackageJsonDeps | undefined): string[] {
  const pnpmWorkspacePath = path.join(root, 'pnpm-workspace.yaml')
  if (existsSync(pnpmWorkspacePath)) {
    try {
      const parsed = parseYaml(readFileSync(pnpmWorkspacePath, 'utf8')) as
        { packages?: unknown } | undefined
      if (Array.isArray(parsed?.packages)) {
        return parsed.packages.filter((glob): glob is string => typeof glob === 'string')
      }
    } catch (error) {
      console.warn(
        `[@maninak/eslint-config] ${pnpmWorkspacePath} could not be parsed, so its ` +
          `\`packages\` are ignored and framework detection falls back to the root ` +
          `package.json \`workspaces\`:`,
        error,
      )
    }
  }

  const workspaces = rootPkg?.workspaces
  if (Array.isArray(workspaces)) {
    return workspaces.filter((glob): glob is string => typeof glob === 'string')
  }
  if (workspaces && Array.isArray(workspaces.packages)) {
    return workspaces.packages.filter((glob): glob is string => typeof glob === 'string')
  }

  return []
}

/** A `package.json` in the consumer's workspace, and the directory it sits in. */
interface WorkspacePackage {
  dir: string
  pkg: PackageJsonDeps
}

const workspaceDepsCache = new Map<string, WorkspacePackage[]>()

/**
 * Every `package.json` in the consumer's workspace, the root one plus each sub-package
 * reachable through the workspace globs, each with its directory. Cached per cwd, since
 * several framework checks share the scan.
 *
 * Framework detection reads DECLARED deps only and never walks `node_modules`, because under
 * pnpm maninak's own transitive deps (`react` via eslint-plugin-vue, `tailwindcss` as an
 * auto-installed peer) resolve too, and a resolvability check would report them as the user's.
 */
function getWorkspacePackages(): WorkspacePackage[] {
  const root = process.cwd()
  const cached = workspaceDepsCache.get(root)
  if (cached) {
    return cached
  }

  const rootPkg = readPackageJsonAt(root)
  const result: WorkspacePackage[] = rootPkg ? [{ dir: root, pkg: rootPkg }] : []

  const globs = getWorkspaceGlobs(root, rootPkg)
  if (globs.length > 0) {
    // Positive globs select package dirs, and a `!`-prefixed glob (pnpm negation) is an ignore
    const positive = globs
      .filter((glob) => !glob.startsWith('!'))
      .map((glob) => `${glob}/package.json`)
    const negative = globs
      .filter((glob) => glob.startsWith('!'))
      .map((glob) => `${glob.slice(1)}/package.json`)

    try {
      const matches = globSync(positive, {
        cwd: root,
        ignore: ['**/node_modules/**', ...negative],
        absolute: true,
      })

      for (const match of matches) {
        const dir = path.dirname(match)
        const pkg = readPackageJsonAt(dir)
        if (pkg) {
          result.push({ dir, pkg })
        }
      }
    } catch (error) {
      console.warn(
        `[@maninak/eslint-config] the workspace packages could not be listed, so framework ` +
          `detection reads only the root package.json:`,
        error,
      )
    }
  }

  workspaceDepsCache.set(root, result)

  return result
}

function getWorkspacePackageJsons(): PackageJsonDeps[] {
  return getWorkspacePackages().map(({ pkg }) => pkg)
}

/**
 * Every directory in the consumer's workspace that holds a `package.json`, nearest first.
 *
 * A dependency declared by a sub-package is installed into THAT package's `node_modules`, not
 * the workspace root's, so anything resolving a consumer's dependency has to search from each
 * of these, since a search from the cwd alone misses it.
 */
export function getWorkspacePackageDirs(): string[] {
  return getWorkspacePackages().map(({ dir }) => dir)
}

function isDeclaredIn(pkg: PackageJsonDeps, name: string): boolean {
  return (
    name in (pkg.dependencies ?? {}) ||
    name in (pkg.devDependencies ?? {}) ||
    name in (pkg.peerDependencies ?? {})
  )
}

/**
 * Whether `name` is declared as a regular, dev, or peer dependency anywhere in the consumer's
 * workspace, in the root `package.json` or any sub-package reachable through the workspace
 * globs.
 */
export function isInConsumerDeps(name: string): boolean {
  return getWorkspacePackageJsons().some((pkg) => isDeclaredIn(pkg, name))
}

/**
 * A consumer's Vue release, as the two components the version-gated rule sections need.
 *
 * It holds two numbers, because a `major.minor` float reads `3.10` as `3.1`, OLDER than 3.5,
 * and would silently drop every 3.5-gated rule the day Vue ships 3.10.
 */
export interface VueVersion {
  major: number
  minor: number
}

const DEFAULT_VUE_VERSION: VueVersion = { major: 3, minor: 5 }

/**
 * The Vue release inferred from the `vue` (or `nuxt`) range declared anywhere in the
 * consumer's workspace, or {@link DEFAULT_VUE_VERSION} when nothing is declared.
 *
 * Only major and minor are kept, because that is all the version-gated rule sections
 * distinguish. Patch versions, pre-release tags and range prefixes (`^`, `~`, `>=`,
 * `workspace:`, `npm:`) are stripped before parsing.
 *
 * Auto-detection is just a default. Consumers who want different gating can override any rule
 * in their own `eslint.config.mjs` by appending a config block that re-sets it.
 */
export function getConsumerVueVersion(): VueVersion {
  for (const pkg of getWorkspacePackageJsons()) {
    const range =
      pkg.dependencies?.['vue'] ??
      pkg.devDependencies?.['vue'] ??
      pkg.peerDependencies?.['vue'] ??
      pkg.dependencies?.['nuxt'] ??
      pkg.devDependencies?.['nuxt']
    if (!range) {
      continue
    }

    const match = /(\d+)\.(\d+)/.exec(range)
    if (match) {
      return { major: Number(match[1]), minor: Number(match[2]) }
    }
  }

  return DEFAULT_VUE_VERSION
}

/** Whether `version` is at least `major.minor`, comparing the two components separately. */
export function isVueAtLeast(version: VueVersion, major: number, minor: number): boolean {
  return version.major > major || (version.major === major && version.minor >= minor)
}

/** Whether the consumer's cwd has a `tsconfig.json` at its root. */
export function hasConsumerTsconfig(): boolean {
  return existsSync(path.join(process.cwd(), 'tsconfig.json'))
}

/*
 * Where a project's own CSS is never found: dependencies, build output, and caches. Scanning
 * them would be slow and would surface a bundled copy of somebody else's entry point as if it
 * were this project's theme.
 */
const THEME_SCAN_IGNORE = [
  '**/node_modules/**',
  '**/dist/**',
  '**/build/**',
  '**/coverage/**',
  '**/vendor/**',
  '**/.git/**',
  '**/.cache/**',
  '**/.nuxt/**',
  '**/.output/**',
  '**/.next/**',
  '**/.svelte-kit/**',
  '**/.vercel/**',
  '**/.netlify/**',
]

const projectCssCache = new Map<string, string[]>()

/**
 * Every CSS file the project owns, as absolute paths, dependencies and build output excluded.
 *
 * Cached per cwd because two features ask. The Tailwind theme scan reads these looking for the
 * entry point, and the CSS rules ask only whether there are any. One walk of the tree answers
 * both, which matters on a monorepo where it costs ~45ms.
 */
export function findProjectCssFiles(root: string): string[] {
  const cached = projectCssCache.get(root)
  if (cached) {
    return cached
  }

  let files: string[]
  try {
    files = globSync(['**/*.css'], { cwd: root, ignore: THEME_SCAN_IGNORE, absolute: true })
    files.sort()
  } catch (error) {
    console.warn(
      `[@maninak/eslint-config] the project's CSS files could not be listed, so the CSS ` +
        `rules and Tailwind theme detection treat the project as having no CSS:`,
      error,
    )
    files = []
  }
  projectCssCache.set(root, files)

  return files
}

/**
 * A package's directory, found by walking `node_modules` up from `startDir` the way Node
 * itself resolves. Deliberately not `require.resolve`, which needs an entry point the package
 * may not expose. A `package.json` is enough to know it is installed and to read its version.
 */
export function findInstalledPackage(name: string, startDir: string): string | undefined {
  let dir = path.resolve(startDir)
  while (true) {
    const candidate = path.join(dir, 'node_modules', ...name.split('/'), 'package.json')
    if (existsSync(candidate)) {
      return path.dirname(candidate)
    }

    const parent = path.dirname(dir)
    if (parent === dir) {
      return undefined
    }
    dir = parent
  }
}

/**
 * The version of `dependency` that `plugin`, one of this preset's own dependencies, loads, or
 * `undefined` when either is missing.
 */
export function resolveDependencyVersion(
  plugin: string,
  dependency: string,
): string | undefined {
  try {
    const requireFromPlugin = createRequire(createRequire(import.meta.url).resolve(plugin))
    return (requireFromPlugin(`${dependency}/package.json`) as { version: string }).version
  } catch {
    return undefined
  }
}

/**
 * Unwraps a CJS/ESM interop `{ default }` wrapper, which plugin packages vary on.
 *
 * It is generic, because an `any` return would silently disable every `ts/no-unsafe-*` check
 * downstream of each call site.
 */
export function interopDefault<T>(module: T): T extends { default: infer D } ? D : T {
  const wrapper = module as { default?: unknown } | null | undefined
  return (wrapper?.default ?? module) as T extends { default: infer D } ? D : T
}

/**
 * The globs of the script files the preset lints, with `.vue` and `.svelte` only where that
 * framework's support is on.
 *
 * A block matching `.vue` or `.svelte` without the framework's parser registered makes ESLint
 * lint the file with the JavaScript parser, which fails on the first line of markup.
 */
export function buildScriptGlobs(frameworks: { vue: boolean; svelte: boolean }): string[] {
  return [
    GLOB_SRC,
    ...(frameworks.vue ? [GLOB_VUE] : []),
    ...(frameworks.svelte ? [GLOB_SVELTE] : []),
  ]
}
