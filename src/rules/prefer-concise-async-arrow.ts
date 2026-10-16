import type { Rule } from 'eslint'

/**
 * Flags `async () => { await expr }` (an async arrow whose block body is a single `await`
 * expression statement) and auto-fixes it to the concise form `async () => await expr`.
 *
 * Prettier always expands a block body to multiline and leaves the concise form alone, so the
 * concise form is the one prettier accepts without rewriting. A body holding a comment is
 * reported without a fix.
 */
const preferConciseAsyncArrow: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    fixable: 'code',
    schema: [],
    messages: {
      preferConcise:
        'Prefer `async () => await expr` over `async () => { await expr }`. ' +
        'Prettier always expands block bodies to multiline; the concise form stays on one line.',
    },
  },

  create(context) {
    const src = context.sourceCode

    return {
      ArrowFunctionExpression(node) {
        if (!node.async) {
          return
        }
        if (node.body.type !== 'BlockStatement') {
          return
        }

        const block = node.body
        const { body: statements } = block
        if (statements.length !== 1) {
          return
        }

        const [statement] = statements
        if (!statement || statement.type !== 'ExpressionStatement') {
          return
        }
        if (statement.expression.type !== 'AwaitExpression') {
          return
        }

        // Collapsing the block would discard any comment sitting inside the braces
        const hasInnerComments = src.getCommentsInside(block).length > 0

        context.report({
          node,
          messageId: 'preferConcise',
          fix: hasInnerComments
            ? undefined
            : (fixer) =>
                // Replace ONLY the block body with the await expression, which preserves the
                // async keyword, params, generics, and any return-type annotation
                fixer.replaceText(block, src.getText(statement.expression)),
        })
      },
    }
  },
}

export default preferConciseAsyncArrow
