import type { Rule } from 'eslint'
import {
  COMMENT_RULE_MESSAGES,
  COMMENT_RULE_SCHEMA,
  DEFAULT_MAX_COLUMNS,
  findCommentIndent,
  formatBlockComment,
  reportCommentFindings,
} from './comment-fill.js'

/** The part of `@eslint/css`'s `SourceCode` this rule reads. */
interface CssSourceCode {
  text: string
  lines: readonly string[]
  comments?: {
    loc: { start: { offset: number; line: number; column: number }; end: { offset: number } }
  }[]
}

/**
 * Formats the `/* *\/` comments of a `.css` file, with the same text logic and options as
 * `comment-format`. It is its own rule because `@eslint/css` hands rules a different
 * `sourceCode`.
 */
const cssCommentFormat: Rule.RuleModule = {
  meta: {
    type: 'layout',
    fixable: 'whitespace',
    schema: COMMENT_RULE_SCHEMA,
    messages: COMMENT_RULE_MESSAGES,
    languages: ['css/css'],
  },

  create(context) {
    const options = context.options[0] as { maxColumns?: number } | undefined
    const max = options?.maxColumns ?? DEFAULT_MAX_COLUMNS
    const src = context.sourceCode as unknown as CssSourceCode
    const nl = src.text.includes('\r\n') ? '\r\n' : '\n'

    return {
      StyleSheet() {
        for (const { loc } of src.comments ?? []) {
          const start = loc.start.offset
          const end = loc.end.offset

          reportCommentFindings(
            context,
            formatBlockComment({
              text: src.text.slice(start, end),
              startColumn: loc.start.column - 1,
              indent: findCommentIndent(src.text, start, end),
              max,
              nl,
            }),
            {
              range: [start, end],
              startLine: loc.start.line,
              columnStart: 1,
              lines: src.lines,
              max,
            },
          )
        }
      },
    }
  },
}

export default cssCommentFormat
