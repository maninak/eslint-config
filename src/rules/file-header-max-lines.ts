import type { Rule } from 'eslint'
import type { Comment, Node, Program } from 'estree'
import { isBlockDirective, isIgnoredLineComment, isLineDirective } from './comment-fill.js'

const DEFAULT_MAX_LINES = 3

type Statement = Program['body'][number]

function isImport(statement: Statement): boolean {
  return (
    statement.type === 'ImportDeclaration' ||
    (statement.type as string) === 'TSImportEqualsDeclaration'
  )
}

function isDirective(statement: Statement): boolean {
  // typescript-estree sets `directive: undefined` on every other expression statement
  return typeof (statement as { directive?: unknown }).directive === 'string'
}

/** The number of statements at the start of `body` that pass `isMatch`. */
function countLeading(body: Statement[], isMatch: (statement: Statement) => boolean): number {
  const firstOther = body.findIndex((statement) => !isMatch(statement))
  return firstOther === -1 ? body.length : firstOther
}

/**
 * The number of lines in a comment holding a letter or digit, so a `*` or a ruler is no text.
 */
function countTextLines(comment: Comment): number {
  const textLines = comment.value.split(/\r?\n/).filter((line) => /[\p{L}\p{N}]/u.test(line))
  return textLines.length
}

/**
 * Reports a file header longer than `max` lines of text. A header is the comment at the top of
 * a file or right after its imports, with a blank line below it. Only a person can shorten
 * prose, so this rule has no fix. `/*!`, `/**`, a shebang and a directive are not headers.
 */
const fileHeaderMaxLines: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    schema: [
      {
        type: 'object',
        properties: { max: { type: 'integer', minimum: 1 } },
        additionalProperties: false,
      },
    ],
    messages: {
      tooLong:
        'File header is {{count}} lines, cap is {{max}}. Move each fact to the line it explains. ' +
        'For a hazard that spans the file: `eslint-disable-next-line ' +
        'maninak/file-header-max-lines -- <why>`.',
    },
  },

  create(context) {
    const options = context.options[0] as { max?: number } | undefined
    const max = options?.max ?? DEFAULT_MAX_LINES
    const src = context.sourceCode
    // A code block in Markdown lints as a virtual file under the `.md`, and has no file header
    if (/\.md[/\\]/.test(context.filename)) {
      return {}
    }

    function isNonHeader(comment: Comment): boolean {
      const opener = src.text.slice(comment.range![0], comment.range![0] + 3)
      if (comment.type === 'Block') {
        return opener === '/**' || opener === '/*!' || isBlockDirective(comment.value)
      }

      return (
        !opener.startsWith('//') ||
        isLineDirective(comment.value) ||
        isIgnoredLineComment(comment.value)
      )
    }

    /** Reports a run of adjacent comments past the cap, when a blank line follows the run. */
    function checkRun(run: Comment[]): void {
      const { end } = run.at(-1)!.loc!
      const restOfLine = src.lines[end.line - 1]!.slice(end.column)
      const lineBelow = src.lines[end.line] ?? ''
      const headers = run.filter((comment) => !isNonHeader(comment))
      const count = headers.reduce((sum, comment) => sum + countTextLines(comment), 0)
      if (restOfLine.trim() !== '' || lineBelow.trim() !== '' || count <= max) {
        return
      }

      const { start } = headers[0]!.loc!
      context.report({
        loc: {
          start,
          end: { line: start.line, column: src.lines[start.line - 1]!.length },
        },
        messageId: 'tooLong',
        data: { count: String(count), max: String(max) },
      })
    }

    function checkHeadersIn(comments: Comment[]): void {
      let run: Comment[] = []
      for (const comment of comments) {
        const last = run.at(-1)
        if (last && comment.loc!.start.line !== last.loc!.end.line + 1) {
          checkRun(run)
          run = []
        }
        run.push(comment)
      }
      if (run.length > 0) {
        checkRun(run)
      }
    }

    /** Checks the comments between two statements, on lines of their own. */
    function checkBetween(before: Node | undefined, after: Node | undefined): void {
      const from = before?.range![1] ?? 0
      const to = after?.range![0] ?? Number.POSITIVE_INFINITY
      const beforeLine = before?.loc!.end.line ?? 0
      const comments = src
        .getAllComments()
        .filter(
          (comment) =>
            comment.range![0] >= from &&
            comment.range![1] <= to &&
            comment.loc!.start.line > beforeLine,
        )
      checkHeadersIn(comments)
    }

    return {
      Program(node) {
        const { body } = node
        // Vue's parser lists the `<script>` tag as the first token, so a statement marks
        // the start
        checkBetween(undefined, body[0])

        const directives = countLeading(body, isDirective)
        if (directives > 0) {
          checkBetween(body[directives - 1], body[directives])
        }

        const imports = countLeading(body.slice(directives), isImport)
        if (imports > 0) {
          checkBetween(body[directives + imports - 1], body[directives + imports])
        }
      },
    }
  },
}

export default fileHeaderMaxLines
