import type { Rule } from 'eslint'
import type { Comment } from 'estree'
import {
  COMMENT_RULE_MESSAGES,
  COMMENT_RULE_SCHEMA,
  DEFAULT_MAX_COLUMNS,
  findCommentIndent,
  formatBlockComment,
  formatHtmlComment,
  isIgnoredLineComment,
  isLineDirective,
  planFill,
  reportCommentFindings,
} from './comment-fill.js'

interface VueText {
  type: string
  range: [number, number]
}

interface VueElement {
  type: string
  name?: string
  children?: VueText[]
  startTag?: { attributes: { key: { name: unknown }; value?: { value: string } | null }[] }
}

interface VueComment {
  type: string
  range: [number, number]
}

interface VueDocument {
  children: VueElement[]
  comments: VueComment[]
}

/**
 * The tokens of plain CSS that can hide a `/*`, ahead of the comment itself. An unclosed one
 * runs to the end, as CSS reads it, so the scan never starts over from inside it.
 */
const CSS_COMMENT_SCAN =
  /\\[\s\S]|"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*'|url\(\s*[^"'\s)][^)]*(?:\)|$)|\/\*[\s\S]*?(?:\*\/|$)/gi

/** Whether a Vue `<style>` block holds plain CSS, which has only block comments. */
function isPlainCssStyle(element: VueElement): boolean {
  const lang = element.startTag?.attributes.find((attribute) => attribute.key.name === 'lang')
  return !lang || ['css', 'postcss'].includes(lang.value?.value ?? '')
}

/**
 * Formats `//` and `/* *\/` comments in JS and TS, and in a `.vue` file its `<script>`, plain
 * CSS `<style>` and template `<!-- -->` comments. JSDoc belongs to `jsdoc-max-len`, and `.css`
 * files to `css-comment-format`.
 *
 * A line past the limit fills its paragraph from that line down. A multi-line block takes the
 * `/*`, ` * text`, ` *\/` shape. A `/*!` banner and every directive stay as written.
 */
const commentFormat: Rule.RuleModule = {
  meta: {
    type: 'layout',
    fixable: 'whitespace',
    schema: COMMENT_RULE_SCHEMA,
    messages: COMMENT_RULE_MESSAGES,
  },

  create(context) {
    const options = context.options[0] as { maxColumns?: number } | undefined
    const max = options?.maxColumns ?? DEFAULT_MAX_COLUMNS
    const src = context.sourceCode
    const text = src.getText()
    const nl = text.includes('\r\n') ? '\r\n' : '\n'

    function reportLine(line: number, messageId: string): void {
      context.report({
        loc: {
          start: { line, column: 0 },
          end: { line, column: src.lines[line - 1]?.length ?? 0 },
        },
        messageId,
        data: { max: String(max) },
      })
    }

    function checkLineRun(run: Comment[]): void {
      const firstLine = run[0]!.loc!.start.line
      const indent = src.lines[firstLine - 1]!.slice(0, run[0]!.loc!.start.column)
      const contents = run.map((comment) => comment.value.replace(/^ /, '').trimEnd())
      const plan = planFill(contents, indent.length + 3, max)

      for (const index of plan.unfixable) {
        reportLine(firstLine + index, 'cannotWrap')
      }

      for (const edit of plan.edits) {
        const start = firstLine + edit.first
        // A wrap that lands a directive word first on a line would switch that directive on
        if (edit.lines.some(isLineDirective)) {
          reportLine(start, 'cannotWrap')
          continue
        }
        const end = firstLine + edit.last
        const lastText = src.lines[end - 1]!
        const from = src.getIndexFromLoc({ line: start, column: 0 })
        const to = src.getIndexFromLoc({ line: end, column: 0 }) + lastText.length
        const replacement = edit.lines.map((line) => `${indent}// ${line}`).join(nl)

        context.report({
          loc: {
            start: { line: start, column: 0 },
            end: { line: end, column: lastText.length },
          },
          messageId: 'tooLong',
          data: { max: String(max) },
          fix: (fixer) => fixer.replaceTextRange([from, to], replacement),
        })
      }
    }

    /**
     * Whether a line comment is prose alone on its line, which can join the lines around it.
     */
    function isFillableLineComment(comment: Comment): boolean {
      const lead = src.lines[comment.loc!.start.line - 1]!.slice(0, comment.loc!.start.column)

      return (
        comment.type === 'Line' &&
        lead.trim() === '' &&
        !isIgnoredLineComment(comment.value) &&
        !isLineDirective(comment.value)
      )
    }

    function checkUnfillableLineComment(comment: Comment): void {
      const line = comment.loc!.start.line
      if (src.lines[line - 1]!.length > max && !isIgnoredLineComment(comment.value)) {
        reportLine(line, isLineDirective(comment.value) ? 'directiveTooLong' : 'cannotWrap')
      }
    }

    function checkBlockComment(comment: Comment): void {
      const [start, end] = comment.range!

      reportCommentFindings(
        context,
        formatBlockComment({
          text: text.slice(start, end),
          startColumn: comment.loc!.start.column,
          indent: findCommentIndent(text, start, end),
          max,
          nl,
        }),
        {
          range: [start, end],
          startLine: comment.loc!.start.line,
          columnStart: 0,
          lines: src.lines,
          max,
        },
      )
    }

    function checkScriptComments(): void {
      let run: Comment[] = []

      function flushRun(): void {
        if (run.length > 0) {
          checkLineRun(run)
        }
        run = []
      }

      for (const comment of src.getAllComments()) {
        // A parser for another template language can list a comment of a different syntax
        const opener = text.slice(comment.range![0], comment.range![0] + 2)
        const last = run.at(-1)
        const isNextToRun =
          last?.loc!.start.line === comment.loc!.start.line - 1 &&
          last.loc.start.column === comment.loc!.start.column
        if (!isNextToRun || !isFillableLineComment(comment)) {
          flushRun()
        }

        if (comment.type === 'Line' && opener === '//') {
          if (isFillableLineComment(comment)) {
            run.push(comment)
          } else {
            checkUnfillableLineComment(comment)
          }
        } else if (opener === '/*' && !comment.value.startsWith('*')) {
          checkBlockComment(comment)
        }
      }
      flushRun()
    }

    function checkCssComment(start: number, end: number): void {
      const loc = src.getLocFromIndex(start)

      reportCommentFindings(
        context,
        formatBlockComment({
          text: text.slice(start, end),
          startColumn: loc.column,
          indent: findCommentIndent(text, start, end),
          max,
          nl,
        }),
        { range: [start, end], startLine: loc.line, columnStart: 0, lines: src.lines, max },
      )
    }

    function checkStyleBlock(element: VueElement): void {
      for (const child of element.children ?? []) {
        const css = text.slice(child.range[0], child.range[1])

        for (const match of css.matchAll(CSS_COMMENT_SCAN)) {
          if (match[0].startsWith('/*')) {
            const start = child.range[0] + match.index
            checkCssComment(start, start + match[0].length)
          }
        }
      }
    }

    function checkTemplateComment(comment: VueComment): void {
      const [start, end] = comment.range
      const commentText = text.slice(start, end)
      if (comment.type !== 'HTMLComment' || !commentText.endsWith('-->')) {
        return
      }
      const loc = src.getLocFromIndex(start)

      reportCommentFindings(
        context,
        formatHtmlComment({
          text: commentText,
          startColumn: loc.column,
          indent: findCommentIndent(text, start, end),
          max,
          nl,
        }),
        { range: [start, end], startLine: loc.line, columnStart: 0, lines: src.lines, max },
      )
    }

    return {
      Program() {
        checkScriptComments()

        const services = src.parserServices as
          { getDocumentFragment?: () => VueDocument | null } | undefined
        const document = services?.getDocumentFragment?.()
        for (const element of document?.children ?? []) {
          if (
            element.type === 'VElement' &&
            element.name === 'style' &&
            isPlainCssStyle(element)
          ) {
            checkStyleBlock(element)
          }
        }

        for (const comment of document?.comments ?? []) {
          checkTemplateComment(comment)
        }
      },
    }
  },
}

export default commentFormat
