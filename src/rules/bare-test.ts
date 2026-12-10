/* Whether a value can stand as a test, bare or negated, for the rules that unwrap one. */

import type { Rule } from 'eslint'
import type { Node } from 'estree'
import type tsModule from 'typescript'
import { createRequire } from 'node:module'

type Typescript = typeof tsModule

export interface TypedEnv {
  ts: Typescript
  checker: tsModule.TypeChecker
  nodeMap: { get: (node: unknown) => tsModule.Node }
}

/**
 * What TypeScript and `ts/no-misused-promises` make of a value left in a test:
 * - `accepted`: it compiles, also in a file TypeScript checks no test in
 * - `rejected`: TS2774, TS2801 or TS2845 fails it, as an always-defined function is, or an
 *   operand of its `&&`, `||` or `??` always has a `then`, which covers the promises
 *   `ts/no-misused-promises` reports
 * - `unknown`: the file is TypeScript parsed without types, so either is possible
 */
export type TestVerdict = 'accepted' | 'rejected' | 'unknown'

const requireFromHere = createRequire(import.meta.url)
let hasWarnedTypescriptMissing = false

/** The `typescript` module, whose flags the type checks read, or `undefined`. */
export function loadTypescript(): Typescript | undefined {
  try {
    return requireFromHere('typescript') as Typescript
  } catch (error) {
    if (!hasWarnedTypescriptMissing) {
      hasWarnedTypescriptMissing = true
      console.warn(
        `[@maninak/eslint-config] maninak/no-nullish-comparison skips null and undefined ` +
          `comparisons, and it and maninak/no-extra-boolean-cast leave a \`!!x\` or ` +
          `\`Boolean(x)\` test unfixed, because the parser has a TypeScript program but ` +
          `"typescript" could not be imported from this package. Add "typescript" to your ` +
          `devDependencies.`,
        error,
      )
    }

    return undefined
  }
}

/** Whether these compiler options keep `null` and `undefined` in types. */
export function isStrictNullChecksOn(
  ts: Typescript,
  options: tsModule.CompilerOptions,
): boolean {
  // TypeScript 6 turned `strict` on by default
  const isStrictByDefault = Number.parseInt(ts.versionMajorMinor, 10) >= 6
  return options.strictNullChecks ?? options.strict ?? isStrictByDefault
}

/**
 * The parts of `node` TypeScript checks when `node` is a test: the right of a nested `&&`,
 * `||` or `??`, and each left down a `||` or `??` run, as its `checker.ts` walks them.
 */
function listTestedParts(node: Node): Node[] {
  const parts: Node[] = []
  function visitRun(start: Node): void {
    let current = start
    visitPart(current)

    while (current.type === 'LogicalExpression' && current.operator !== '&&') {
      current = current.left
      visitPart(current)
    }
  }

  function visitPart(part: Node): void {
    const location = part.type === 'LogicalExpression' ? part.right : part
    if (location.type === 'LogicalExpression') {
      visitRun(location)
    } else {
      parts.push(location.type === 'ChainExpression' ? location.expression : location)
    }
  }
  visitRun(node)

  return parts
}

function isRejectedPart(part: Node, env: TypedEnv): boolean {
  const { ts, checker } = env
  const tsNode = env.nodeMap.get(part)
  const type = checker.getTypeAtLocation(tsNode)
  if (type.flags & ts.TypeFlags.EnumLiteral && ts.isPropertyAccessExpression(tsNode)) {
    const owner = checker.getSymbolAtLocation(tsNode.expression)
    if (owner && owner.flags & ts.SymbolFlags.Enum) {
      return true
    }
  }

  return type.getCallSignatures().length > 0 || Boolean(type.getProperty('then'))
}

/** The node types whose value is always a primitive, such as `n > 1` or `'a'`. */
const primitiveForms = new Set([
  'BinaryExpression',
  'Literal',
  'TemplateLiteral',
  'UnaryExpression',
  'UpdateExpression',
])

/**
 * The operands of every `&&`, `||` and `??` in `node`, which `ts/no-misused-promises` checks.
 */
function listLogicalLeaves(node: Node): Node[] {
  if (node.type === 'LogicalExpression') {
    return [...listLogicalLeaves(node.left), ...listLogicalLeaves(node.right)]
  }

  return [node.type === 'ChainExpression' ? node.expression : node]
}

/**
 * Whether every member of the leaf's type has a `then`, a superset of the promises
 * `ts/no-misused-promises` reports.
 */
function isAlwaysThenable(leaf: Node, env: TypedEnv): boolean {
  const type = env.checker.getTypeAtLocation(env.nodeMap.get(leaf))
  return Boolean(env.checker.getApparentType(type).getProperty('then'))
}

interface SfcFragment {
  children: {
    type: string
    name?: string
    startTag?: { attributes: { key: { name: unknown }; value: { value?: unknown } | null }[] }
  }[]
}

/** Whether the file is JavaScript: a `.js` kind, or a `.vue` with no `lang="ts"` script. */
function isJavascriptFile(context: Rule.RuleContext): boolean {
  const { filename, sourceCode } = context
  if (!filename.endsWith('.vue')) {
    return /\.[cm]?jsx?$/.test(filename)
  }
  const services = sourceCode.parserServices as {
    getDocumentFragment?: () => SfcFragment | null
  }
  const fragment = services.getDocumentFragment?.()

  return Boolean(
    fragment?.children.every(
      (element) =>
        element.type !== 'VElement' ||
        element.name !== 'script' ||
        !element.startTag?.attributes.some(
          ({ key, value }) => key.name === 'lang' && /^tsx?$/.test(String(value?.value)),
        ),
    ),
  )
}

/**
 * Whether TypeScript checks this file's tests, as it does JavaScript under `checkJs`. A
 * comment starting with `@ts-check` anywhere in the file counts, which errs toward checked.
 */
function isTypeCheckedScript(
  context: Rule.RuleContext,
  options: tsModule.CompilerOptions | undefined,
): boolean {
  return (
    !isJavascriptFile(context) ||
    Boolean(options?.checkJs) ||
    context.sourceCode.getAllComments().some(({ value }) => /^\s*@ts-check\b/.test(value))
  )
}

/**
 * Builds the judge of a file's tests, for a value left `bare` or under a `negated` `!`. The
 * judge is strict, in that it rejects an always-defined function even where TypeScript lets
 * one pass because the test's body calls it.
 */
export function createTestJudge(
  context: Rule.RuleContext,
): (node: Node, form?: 'bare' | 'negated') => TestVerdict {
  const { program, esTreeNodeToTSNodeMap: nodeMap } = (context.sourceCode.parserServices ??
    {}) as {
    program?: tsModule.Program | null
    esTreeNodeToTSNodeMap?: TypedEnv['nodeMap']
  }
  if (!nodeMap) {
    return () => 'accepted'
  }
  const isChecked = isTypeCheckedScript(context, program?.getCompilerOptions())
  const ts = program ? loadTypescript() : undefined
  if (!program || !ts) {
    // With no program, `ts/no-misused-promises` does not run either
    return (node, form = 'bare') =>
      isChecked &&
      form === 'bare' &&
      !listTestedParts(node).every((part) => primitiveForms.has(part.type))
        ? 'unknown'
        : 'accepted'
  }
  const env: TypedEnv = { ts, checker: program.getTypeChecker(), nodeMap }
  // TypeScript skips these checks without `strictNullChecks`
  const isTestChecked = isChecked && isStrictNullChecksOn(ts, program.getCompilerOptions())

  return (node, form = 'bare') => {
    const isRejectedByTypescript =
      form === 'bare' &&
      isTestChecked &&
      listTestedParts(node).some((part) => isRejectedPart(part, env))
    const hasPromise = listLogicalLeaves(node).some((leaf) => isAlwaysThenable(leaf, env))

    return isRejectedByTypescript || hasPromise ? 'rejected' : 'accepted'
  }
}
