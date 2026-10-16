/* Type-aware linting for projects on TypeScript 7, which ships no classic JS API. */

import type { ResolveFnOutput } from 'node:module'
import { readFileSync } from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** The npm alias this package installs TypeScript 6 under, in its `dependencies`. */
const TYPESCRIPT6_ALIAS = 'typescript6'

let isRegistered = false
let hasWarnedBridgeMissing = false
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

  registerHooks({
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
        return { url: pathToFileURL(resolvedPath).href, shortCircuit: true }
      } catch (error) {
        warnBridgeMissingOnce(error)
        return nextResolve(specifier, context)
      }
    },
  })
}
