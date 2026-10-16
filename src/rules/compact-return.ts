import type { Rule } from 'eslint'
import type { Node } from 'estree'

/**
 * Owns the blank-line-before-`return` policy, applied to a `return` that has a preceding
 * sibling statement in the same block:
 * - Compact body (the block holds exactly two statements and both are single-line): the
 *   `return` MUST NOT have a blank line before it.
 * - Any other body: the `return` MUST have exactly one blank line before it.
 *
 * The fix only ever adds or removes blank lines, and preserves any comment in the gap.
 * `padding-line-between-statements` must not also set `always(*, return)`, because the two
 * fixers disagree on the compact case and never converge.
 */
const compactReturn: Rule.RuleModule = {
  meta: {
    type: 'layout',
    fixable: 'whitespace',
    schema: [],
    messages: {
      noBlankInCompact:
        'Remove the blank line before `return`: a two-statement body should stay compact.',
      blankRequired:
        'Add a blank line before `return` to separate it from the statement above.',
    },
  },

  create(context) {
    const src = context.sourceCode

    /** Whether `node` begins and ends on the same source line. */
    function isSingleLine(node: Node): boolean {
      return node.loc?.start.line === node.loc?.end.line
    }

    /**
     * Counts blank lines in the gap between `prev` and `next`, treating any comment lines in
     * the gap as non-blank so that comment-adjacent spacing is never collapsed by this rule.
     */
    function countBlankLinesBetween(prev: Node, next: Node): number {
      const prevEndLine = prev.loc?.end.line ?? 0
      const nextStartLine = next.loc?.start.line ?? 0

      const commentLines = new Set<number>()
      const commentsBetween = src.getCommentsBefore(next)
      for (const comment of commentsBetween) {
        const start = comment.loc?.start.line ?? 0
        const end = comment.loc?.end.line ?? 0
        for (let line = start; line <= end; line++) {
          commentLines.add(line)
        }
      }

      let blanks = 0
      for (let line = prevEndLine + 1; line < nextStartLine; line++) {
        if (!commentLines.has(line)) {
          blanks++
        }
      }

      return blanks
    }

    /** The statement list a node lives in, for a block, program, or switch case parent. */
    function getSiblingStatementsOf(parent: Node): Node[] | undefined {
      if (parent.type === 'BlockStatement' || parent.type === 'Program') {
        return parent.body
      }
      if (parent.type === 'SwitchCase') {
        return parent.consequent
      }

      return undefined
    }

    function checkReturn(node: Node & { type: 'ReturnStatement' }): void {
      const parent = (node as unknown as { parent?: Node }).parent
      if (!parent) {
        return
      }

      // Only handle returns that live directly in a statement list with siblings
      const body = getSiblingStatementsOf(parent)
      if (!body) {
        return
      }

      const index = body.indexOf(node)
      if (index <= 0) {
        return // first statement, or not found, so nothing to separate
      }

      const prev = body[index - 1] as Node

      const isCompact =
        parent.type === 'BlockStatement' &&
        body.length === 2 &&
        isSingleLine(prev) &&
        isSingleLine(node)

      const blanks = countBlankLinesBetween(prev, node)

      if (isCompact && blanks > 0) {
        context.report({
          node,
          messageId: 'noBlankInCompact',
          fix(fixer) {
            const gap = src.getText().slice(prev.range![1], node.range![0])
            // Drop only the whitespace-only lines in the gap. The first segment (whatever
            // trails the previous statement, e.g. a `// comment`), the last (the indentation
            // before `return`) and any standalone comment line between them are kept.
            const segments = gap.split('\n')
            const kept = segments.filter(
              (segment, i) =>
                i === 0 || i === segments.length - 1 || segment.trim().length > 0,
            )

            return fixer.replaceTextRange([prev.range![1], node.range![0]], kept.join('\n'))
          },
        })

        return
      }

      if (!isCompact && blanks === 0) {
        context.report({
          node,
          messageId: 'blankRequired',
          fix(fixer) {
            /*
             * Anchor the blank on the token or comment immediately before `return`, so a
             * comment TRAILING the previous statement stays attached to it. A comment on its
             * own line documents the `return` below it, so the blank goes above that comment.
             */
            let before = src.getTokenBefore(node, { includeComments: true })
            while (before && isOwnLineComment(before)) {
              before = src.getTokenBefore(before, { includeComments: true })
            }

            return before ? fixer.insertTextAfter(before, '\n') : null
          },
        })
      }
    }

    /** Whether `token` is a comment with nothing but whitespace before it on its line. */
    function isOwnLineComment(token: { type: string; range?: [number, number] }): boolean {
      if (token.type !== 'Line' && token.type !== 'Block') {
        return false
      }

      const text = src.getText()
      const lineStart = text.lastIndexOf('\n', token.range![0]) + 1

      return text.slice(lineStart, token.range![0]).trim().length === 0
    }

    return {
      ReturnStatement: checkReturn,
    }
  },
}

export default compactReturn
