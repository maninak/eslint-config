import { readFileSync } from 'node:fs'
import path from 'node:path'
import { ESLint } from 'eslint'
import maninak from '../src/index.js'

const SEVERITY = { 0: 'off', 1: 'warn', 2: 'error' } as const
const eslintCache = new Map<string, Promise<ESLint>>()

/**
 * Returns an ESLint instance configured with maninak(`options`), memoized by a deterministic
 * key derived from `process.cwd()` and `options`. Building antfu's flat config and loading the
 * plugin tree dominates per-call cost; without this cache every test pays it. The cwd is part
 * of the key because maninak's framework auto-detection reads `process.cwd()/package.json` at
 * config-build time, so two tests under different cwds need different ESLint instances.
 */
async function getEslint(options: Parameters<typeof maninak>[0] = {}): Promise<ESLint> {
  // `undefined` values are spelled out, since `{ vue: undefined }` must not share `{}`'s instance
  const optionsKey = JSON.stringify(options ?? {}, (_key, value: unknown) =>
    value === undefined ? '__undefined__' : value,
  )
  const key = `${process.cwd()}::${optionsKey}`
  let pending = eslintCache.get(key)
  if (!pending) {
    pending = (async () => {
      const config = await maninak(options)

      return new ESLint({
        overrideConfigFile: true,

        overrideConfig: config,
      })
    })()
    eslintCache.set(key, pending)
  }

  return await pending
}

/**
 * Resolves the effective rule entry ESLint would apply for `filePath` under maninak's config.
 *
 * Returns a tuple `[severity, ...options]` where `severity` is `'off' | 'warn' | 'error'`.
 * ESLint represents severities internally as numbers (0/1/2); we normalize to strings so
 * assertions read naturally and stay stable across ESLint internals.
 *
 * Returns `undefined` if the rule has no entry for that file. Use this to lock in which rules
 * survive antfu's defaults plus our overrides. A future antfu/plugin bump that silently shifts
 * a rule between buckets, strips its severity, or renames it will fail loudly.
 */
export async function resolveRule(
  filePath: string,
  ruleName: string,
  options: Parameters<typeof maninak>[0] = {},
): Promise<['off' | 'warn' | 'error', ...unknown[]] | undefined> {
  const eslint = await getEslint(options)
  const resolved = (await eslint.calculateConfigForFile(filePath)) as
    { rules?: Record<string, [number, ...unknown[]] | undefined> } | undefined
  const raw = resolved?.rules?.[ruleName]
  if (!raw) {
    return undefined
  }
  const [num, ...rest] = raw

  return [SEVERITY[num as 0 | 1 | 2], ...rest]
}

export interface LintResult {
  ruleId: string | null
  severity: number
  line: number
  message: string
}

/**
 * Lints a fixture file on disk under maninak(`options`) and returns the raw results. Use this
 * for behavioural tests: feed a fixture that contains a known violation, assert which rule
 * fires (or doesn't). Tests can also assert the absence of a rule to lock in that an
 * intentionally-disabled rule (e.g. `ts/no-floating-promises`) stays off.
 */
export async function lint(
  fixturePath: string,
  options: Parameters<typeof maninak>[0] = {},
): Promise<LintResult[]> {
  const eslint = await getEslint(options)
  const results = await eslint.lintFiles([fixturePath])

  return results.flatMap((result) =>
    result.messages.map((msg) => ({
      ruleId: msg.ruleId ?? null,
      severity: msg.severity,
      line: msg.line,
      message: msg.message,
    })),
  )
}

/**
 * Lints `fixturePath` under maninak(`options`) with autofix enabled and returns the fixed
 * source (or the original text when nothing was fixed). Use this for the few rules whose
 * maninak-specific choice lives in the *fix output* rather than in whether the rule fires,
 * e.g. `ts/consistent-type-imports` with `fixStyle: 'inline-type-imports'`. Kept separate from
 * the memoized {@link lint} path because fixing needs its own `fix: true` ESLint instance.
 */
export async function lintAndFix(
  fixturePath: string,
  options: Parameters<typeof maninak>[0] = {},
): Promise<string> {
  const config = await maninak(options)
  const eslint = new ESLint({ overrideConfigFile: true, overrideConfig: config, fix: true })
  const results = await eslint.lintFiles([fixturePath])
  const fixed = results[0]?.output ?? readFileSync(fixturePath, 'utf-8')

  return fixed
}

/**
 * Like {@link lintAndFix}, but applies only `ruleId`'s own fixes. Use it to assert what a rule
 * actually produces: under the full fixer, prettier reformats whatever the rule emitted, so a
 * rule that indents its output wrongly still ends up looking right and the test proves
 * nothing.
 */
export async function lintAndFixRule(
  fixturePath: string,
  ruleId: string,
  options: Parameters<typeof maninak>[0] = {},
): Promise<string> {
  const config = await maninak(options)
  const eslint = new ESLint({
    overrideConfigFile: true,
    overrideConfig: config,
    fix: (message) => message.ruleId === ruleId,
  })
  const results = await eslint.lintFiles([fixturePath])

  return results[0]?.output ?? readFileSync(fixturePath, 'utf-8')
}

/**
 * Temporarily chdirs to `desiredCwd` (resolved relative to the maninak repo root, not to the
 * caller) for the duration of `callee`, then restores the previous cwd. Use this when a test
 * needs maninak's framework auto-detection to see specific deps in `package.json`, for
 * example, Vue rules only load when the consumer's `package.json` declares `vue`.
 */
export async function callAtDir<T>(desiredCwd: string, callee: () => Promise<T>): Promise<T> {
  const prev = process.cwd()
  process.chdir(path.resolve(prev, desiredCwd))

  try {
    return await callee()
  } finally {
    process.chdir(prev)
  }
}

/**
 * Builds the pair of lookups every rule-fixture suite needs, bound to one fixture and one
 * rule.
 *
 * A fixture marks each scenario with an `@case <name>` comment, so a case owns the lines from
 * just after its anchor up to the next anchor. Binding fixture and rule once keeps the call
 * sites to `caseHasViolation(results, 'some-case')`.
 */
export function createCaseHelpers(
  fixture: string,
  ruleId: string,
): {
  getCaseArea: (caseName: string) => { start: number; end: number }
  caseHasViolation: (results: LintResult[], caseName: string) => boolean
} {
  /** Returns the {start, end} line range (1-indexed, inclusive) for a fixture case. */
  function getCaseArea(caseName: string): { start: number; end: number } {
    const lines = readFileSync(fixture, 'utf-8').split('\n')
    const startIdx = lines.findIndex((ln) => ln.includes(`@case ${caseName}`))

    if (startIdx === -1) {
      throw new Error(`Case not found in ${fixture}: ${caseName}`)
    }

    const endIdx = lines.findIndex((ln, idx) => idx > startIdx && ln.includes('@case'))
    const start = startIdx + 2 // first code line after the anchor comment (1-indexed)
    const end = endIdx === -1 ? lines.length : endIdx + 1

    return { start, end }
  }

  /** Whether any `ruleId` finding in `results` lands inside the named case. */
  function caseHasViolation(results: LintResult[], caseName: string): boolean {
    const { start, end } = getCaseArea(caseName)

    return results.some(
      (result) => result.ruleId === ruleId && result.line >= start && result.line <= end,
    )
  }

  return { getCaseArea, caseHasViolation }
}
