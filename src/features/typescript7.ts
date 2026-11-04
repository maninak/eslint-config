/* Type-aware linting for projects on TypeScript 7, which ships no classic JS API. */

import type { ResolveFnOutput } from 'node:module'
import { readFileSync } from 'node:fs'
import nodeModule, { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isMainThread } from 'node:worker_threads'

/** The npm alias this package installs TypeScript 6 under, in its `dependencies`. */
const TYPESCRIPT6_ALIAS = 'typescript6'

let isRegistered = false
let hasWarnedBridgeMissing = false
let hasWarnedPnp = false
let hasWarnedBridgeActive = false
const majorByManifestUrl = new Map<string, number>()

function readTypescriptMajor(manifestUrl: string): number {
  const cached = majorByManifestUrl.get(manifestUrl)
  if (cached !== undefined) {
    return cached
  }
  const manifest = JSON.parse(readFileSync(fileURLToPath(manifestUrl), 'utf8')) as {
    version: string
  }
  const major = Number.parseInt(manifest.version, 10)
  majorByManifestUrl.set(manifestUrl, major)

  return major
}

function warnBridgeMissingOnce(error: unknown): void {
  if (hasWarnedBridgeMissing) {
    return
  }
  hasWarnedBridgeMissing = true
  console.warn(
    `[@maninak/eslint-config] this project is on TypeScript 7, but the TypeScript 6 copy ` +
      `the preset ships under "${TYPESCRIPT6_ALIAS}" could not be resolved, so type-aware ` +
      `linting runs against TypeScript 7 and typescript-eslint is likely to refuse it:`,
    error,
  )
}

/**
 * Says that TypeScript 6 is doing the checking, which nothing else shows at run time. Delete
 * this along with the bridge when typescript-eslint supports TypeScript 7.1.
 */
function warnBridgeActiveOnce(): void {
  // Each ESLint worker loads this module again, so only the main thread speaks
  if (hasWarnedBridgeActive || !isMainThread) {
    return
  }
  hasWarnedBridgeActive = true
  process.emitWarning(
    `this project is on TypeScript 7, which typescript-eslint cannot load yet, so it runs on ` +
      `the TypeScript 6 that @maninak/eslint-config ships.`,
    { code: 'MANINAK_TS6_BRIDGE' },
  )
}

function warnPnpOnce(): void {
  if (hasWarnedPnp || !process.versions['pnp']) {
    return
  }
  hasWarnedPnp = true
  console.warn(
    `[@maninak/eslint-config] under Yarn Plug'n'Play the TypeScript 6 copy that checks this ` +
      `TypeScript 7 project cannot resolve types from your dependencies, so the ` +
      `ts/no-unsafe-* rules report every use of a value from a package. Set "nodeLinker: ` +
      `node-modules" in .yarnrc.yml.`,
  )
}

/** Whether the `typescript` installed for the lint root is 7 or later. */
function isRootOnTypescript7(): boolean {
  try {
    const manifestPath = createRequire(path.join(process.cwd(), 'package.json')).resolve(
      'typescript/package.json',
    )

    return readTypescriptMajor(pathToFileURL(manifestPath).href) >= 7
  } catch {
    return false
  }
}

/**
 * Points every `typescript` import in this process at the TypeScript 6 this package ships,
 * wherever the importer's own `typescript` is 7 or later. Other importers are untouched.
 *
 * typescript-eslint needs the classic API, which TypeScript 7 dropped, and throws at load on
 * finding 7. TypeScript 6 checks with the same semantics 7 ports. `typescript/unstable/*` is
 * TypeScript 7's own API and always resolves as asked. Revisit when typescript-eslint
 * supports TypeScript 7.1.
 */
export function registerTypescript6Bridge(): void {
  if (isRegistered) {
    return
  }
  isRegistered = true

  // Bun has no `registerHooks`, so a TypeScript 6 project lints as before and 7 cannot
  if (typeof nodeModule.registerHooks !== 'function') {
    if (isRootOnTypescript7()) {
      console.warn(
        `[@maninak/eslint-config] this project is on TypeScript 7, but this runtime has no ` +
          `module.registerHooks, so the preset cannot hand typescript-eslint its TypeScript 6 ` +
          `copy and typescript-eslint will refuse TypeScript 7. Run ESLint with Node 22.22.2 or later.`,
      )
    }

    return
  }

  nodeModule.registerHooks({
    resolve(specifier, context, nextResolve): ResolveFnOutput {
      const isTypescript = specifier === 'typescript' || specifier.startsWith('typescript/')
      if (!isTypescript || specifier.startsWith('typescript/unstable/')) {
        return nextResolve(specifier, context)
      }

      let manifestUrl: string
      try {
        manifestUrl = nextResolve('typescript/package.json', context).url
      } catch {
        // No `typescript` reachable, or it hides its package.json, so resolve as asked
        return nextResolve(specifier, context)
      }
      if (!(readTypescriptMajor(manifestUrl) >= 7)) {
        return nextResolve(specifier, context)
      }

      const bridged = `${TYPESCRIPT6_ALIAS}${specifier.slice('typescript'.length)}`

      /*
       * Resolved from this file by hand, because a `require()` keeps resolving from its own
       * caller whatever `parentURL` the hook passes on. TypeScript 6 has no `exports` map, so
       * the CommonJS lookup finds the same file an `import` would.
       */
      try {
        const resolvedPath = createRequire(import.meta.url).resolve(bridged)
        warnBridgeActiveOnce()
        warnPnpOnce()

        return { url: pathToFileURL(resolvedPath).href, shortCircuit: true }
      } catch (error) {
        warnBridgeMissingOnce(error)
        return nextResolve(specifier, context)
      }
    },
  })
}
