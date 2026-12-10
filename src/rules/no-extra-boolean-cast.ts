/* ESLint's `no-extra-boolean-cast`, kept from unwrapping a test TypeScript would reject. */

import type { Rule } from 'eslint'
import type { Node } from 'estree'
import { builtinRules } from 'eslint/use-at-your-own-risk'
import { createTestJudge } from './bare-test.js'
import { filterRuleReports } from './filter-reports.js'

/** The value a `!!x` or `Boolean(x)` cast hands on, or `undefined` for another node. */
function readCastValue(node: Node): Node | undefined {
  if (
    node.type === 'UnaryExpression' &&
    node.operator === '!' &&
    node.argument.type === 'UnaryExpression' &&
    node.argument.operator === '!'
  ) {
    return node.argument.argument
  }
  const argument = node.type === 'CallExpression' ? node.arguments[0] : undefined

  return argument && argument.type !== 'SpreadElement' ? argument : undefined
}

/** Whether TypeScript checks the value that replaces `node`, as an `if` test or `&&` left. */
function isCheckedTestSpot(node: Rule.Node): boolean {
  const { parent } = node
  if (parent?.type === 'IfStatement' || parent?.type === 'ConditionalExpression') {
    return parent.test === node
  }

  return parent?.type === 'LogicalExpression'
}

const coreRule = builtinRules.get('no-extra-boolean-cast')!
const filteredRule = filterRuleReports(coreRule, (context) => {
  let judge: ReturnType<typeof createTestJudge> | undefined

  return (descriptor) => {
    const node = (descriptor as { node?: Rule.Node }).node
    const value = node && isCheckedTestSpot(node) ? readCastValue(node) : undefined
    if (!node || !value) {
      return descriptor
    }
    judge ??= createTestJudge(context)
    const verdict = judge(value)
    if (verdict === 'rejected') {
      return undefined
    }
    if (verdict === 'accepted') {
      return descriptor
    }

    return {
      node,
      messageId: 'redundantCastUntyped',
      data: { operand: context.sourceCode.getText(value) },
    }
  }
})

/**
 * Reports what ESLint's rule does, except that a cast TypeScript needs stays, as `!!fn` on an
 * always-defined function does in `if (!!fn)`, because `if (fn)` fails with TS2774. With no
 * types in a TypeScript file, such a report carries no fix.
 */
const noExtraBooleanCast: Rule.RuleModule = {
  ...filteredRule,
  meta: {
    ...coreRule.meta,
    messages: {
      ...coreRule.meta?.messages,
      redundantCastUntyped:
        'Redundant boolean cast, unless `{{operand}}` is always a function, a promise or an ' +
        'enum member. No autofix without type information.',
    },
  },
}

export default noExtraBooleanCast
