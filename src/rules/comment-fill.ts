/* The text logic shared by `comment-format`, `css-comment-format` and `jsdoc-max-len`. */

import type { Rule } from 'eslint'

export const DEFAULT_MAX_COLUMNS = 95

/**
 * The length a last-line word stays under to pull a second word down. A path may sit alone.
 */
const SHORT_LAST_WORD_LENGTH = 20
const LIST_MARKER = /^(?:[-*+]|\d+[.)])\s+/
const FENCE = /^(?:```|~~~)/
const RULER = /^[-=*#_~+]{3,}$/
const SOURCE_MAP = /^#\s*source(?:Mapping)?URL=/
const TODO_MARKER = /^(?:TODO|FIXME|NOTE|XXX|HACK|WARNING|TEMPORARY)\b/
const LABEL = /^[\p{L}\d_-]+:(?=\s|$)/u
const CAPITALIZED_WORD = /^[A-Z][a-z']+\b/

/** Text that a tool reads, in any comment form. */
const DIRECTIVE =
  /^(?:eslint-(?:disable|enable)|oxlint-|biome-ignore|stylelint-|tslint:|prettier-ignore|deno-(?:lint|fmt)-ignore|noinspection\b|NOSONAR\b|nosemgrep\b|cspell:|spell-checker:|ts-(?:ignore|expect-error|nocheck)\b|(?:istanbul|c8|v8|node:coverage)\s+(?:ignore|disable|enable)|webpack[A-Z]|turbopack[A-Z]|vite-ignore|purgecss\s|jshint\b|jslint\b|dprint-ignore|cssnano-ignore|postcss-|rtl:|autoprefixer[:\s]|csslint\s|#\S|[:!/@])/

/** Text that a tool reads only in a block comment, so `// global state` stays prose. */
const BLOCK_DIRECTIVE =
  /^(?:eslint\s[\s,{[(]*(?:"[^"]*"|'[^']*'|[^\s,{[(:"']+)\s*:|eslint-env\s|(?:globals?|exported)\s[\s,]*["']?[\p{ID_Continue}$]+["']?(?:\s*[:,]|(?:[\s,:]+["']?[\p{ID_Continue}$]+["']?)*[\s,]*(?:--|$)))/u

const TS_LAST_LINE_DIRECTIVE = /^[/*\s]*@ts-(?:ignore|expect-error)/

/** Line shapes of commented-out code, tested with inline spans masked out. */
const CODE_SHAPES = [
  /^(?:const|let|var)\s+\S.*=/,
  /^(?:if|for|while|switch|catch)\s*\(/,
  /^(?:import|export)\s+(?:[_{*]|default\b|type\b|const\b|function\b|class\b|async\b)/,
  /^(?:async\s+)?function[\s*(]/,
  /^(?:class|interface|type|enum)\s+\w.*[={]/,
  /^await\s+[\w.$]+\(/,
  /^[\w.$]+\s*[-+*/]?=\s/,
  /^[\w.$]+\(.*\)[;,]?$/,
  /^[\w$'"-]+:\s+\S+,$/,
  /^[})\]]/,
  /[{;]$/,
  /=>/,
]

export const COMMENT_RULE_SCHEMA: NonNullable<Rule.RuleMetaData['schema']> = [
  {
    type: 'object',
    properties: { maxColumns: { type: 'integer', minimum: 1 } },
    additionalProperties: false,
  },
]

export const COMMENT_RULE_MESSAGES = {
  tooLong: 'This comment line exceeds the {{max}}-column limit. `--fix` wraps it.',
  shape:
    'Give this block comment `/*` and `*/` on their own lines and ` * ` before each line.',
  cannotWrap:
    'This comment line exceeds the {{max}}-column limit and cannot wrap. Shorten or move it.',
  directiveTooLong:
    'This comment line exceeds the {{max}}-column limit and reads as a directive, which stops working if it wraps. Shorten it.',
}

export type CommentMessageId = keyof typeof COMMENT_RULE_MESSAGES

/** One report on a comment, with lines counted from the comment's first line. */
export interface CommentFinding {
  messageId: CommentMessageId
  line: number
  lastLine: number
  /** The whole comment rewritten, absent when only a person can fix it. */
  replacement?: string
}

/** Text lines from `first` to `last`, to replace with `lines`. */
interface FillEdit {
  first: number
  last: number
  lines: string[]
}

interface FillPlan {
  edits: FillEdit[]
  /** Indexes of over-long lines that no wrap can fix. */
  unfixable: number[]
}

/** A comment's text lines, where `origin` holds each line's position inside the comment. */
interface CommentBody {
  lines: string[]
  origin: number[]
}

/** Where a comment sits, with `indent` absent unless the comment is alone on its lines. */
export interface CommentSite {
  text: string
  startColumn: number
  indent: string | undefined
  max: number
  nl: string
}

/** Maps the start of each `code` or balanced `{...}` span to the offset just past it. */
function mapInlineSpanEnds(text: string): Map<number, number> {
  const ends = new Map<number, number>()
  const openBraces: number[] = []
  for (let index = 0; index < text.length; index++) {
    if (text[index] === '{') {
      openBraces.push(index)
    } else if (text[index] === '}' && openBraces.length > 0) {
      ends.set(openBraces.pop()!, index + 1)
    }
  }

  // A run of backticks closes at the next run of its length. The tail of an unclosed run can
  // still open a shorter span.
  const nextRunStarts = new Map<number, number>()
  for (const { 0: ticks, index: runStart } of [...text.matchAll(/`+/g)].reverse()) {
    for (let length = ticks.length; length > 0; length--) {
      const closer = nextRunStarts.get(length)
      if (closer !== undefined) {
        ends.set(runStart + ticks.length - length, closer + length)
      }
    }
    nextRunStarts.set(ticks.length, runStart)
  }

  return ends
}

/**
 * Splits `text` into alternating words and the gaps between them, as `split(/(\s+)/)` does,
 * with a `code` span or a balanced `{...}` span staying inside its word. A span longer than
 * `maxSpanLength` splits at its own gaps.
 */
export function splitAtWordGaps(text: string, maxSpanLength = Infinity): string[] {
  const spanEnds = mapInlineSpanEnds(text)
  const parts: string[] = []
  let wordStart = 0
  let index = 0

  while (index < text.length) {
    if (/\s/.test(text[index]!)) {
      const gap = /^\s+/.exec(text.slice(index))![0]
      parts.push(text.slice(wordStart, index), gap)
      index += gap.length
      wordStart = index
      continue
    }
    const spanEnd = spanEnds.get(index)
    index = spanEnd !== undefined && spanEnd - index <= maxSpanLength ? spanEnd : index + 1
  }
  parts.push(text.slice(wordStart))

  return parts
}

function listWords(text: string): string[] {
  return splitAtWordGaps(text).filter((part, index) => index % 2 === 0 && part !== '')
}

/** Masks each inline span as `_`, so a test for code or a table reads the prose around it. */
export function maskInlineSpans(text: string): string {
  const spanEnds = mapInlineSpanEnds(text)
  let masked = ''
  let index = 0

  while (index < text.length) {
    const spanEnd = spanEnds.get(index)
    masked += spanEnd === undefined ? text[index] : '_'
    index = spanEnd ?? index + 1
  }

  return masked
}

function isCodeLike(trimmed: string): boolean {
  const masked = maskInlineSpans(trimmed)
  // A closing brace ends a line of code, and also the prose `{@link x}`, which the mask hides
  const endsInCodeBrace = trimmed.endsWith('}') && !/\{@[^{}]*\}$/.test(trimmed)

  return endsInCodeBrace || CODE_SHAPES.some((shape) => shape.test(masked))
}

/** Whether a line of an HTML comment holds a template expression or code. */
function isTemplateCodeLike(trimmed: string): boolean {
  return trimmed.includes('{{') || isCodeLike(trimmed)
}

/** Whether a line keeps its meaning only on one line, so it never joins or splits. */
function isUnwrappable(trimmed: string, isCode: (trimmed: string) => boolean): boolean {
  const masked = maskInlineSpans(trimmed)

  return (
    /^[>#]/.test(trimmed) ||
    trimmed.includes('-->') ||
    trimmed.endsWith('\\') ||
    masked.includes('|') ||
    /\S {2,}\S/.test(masked) ||
    isCode(trimmed)
  )
}

/** Whether a line opens with a label, as `ponytail:` or `known-limit:`. */
export function opensWithLabel(trimmed: string): boolean {
  return LABEL.test(trimmed)
}

/** Whether a line opens something of its own, so the paragraph above stops before it. */
function opensNewParagraph(trimmed: string): boolean {
  return (
    /^[@\-*+>#]/.test(trimmed) ||
    LIST_MARKER.test(trimmed) ||
    FENCE.test(trimmed) ||
    RULER.test(trimmed) ||
    TODO_MARKER.test(trimmed) ||
    opensWithLabel(trimmed)
  )
}

function continuesParagraph(
  previous: string,
  next: string,
  hang: string,
  isCode: (trimmed: string) => boolean,
): boolean {
  const before = previous.trim()
  const after = next.trim()
  if (after === '' || /^\s*/.exec(next)![0] !== hang) {
    return false
  }
  if (opensNewParagraph(after) || isUnwrappable(after, isCode)) {
    return false
  }
  // A colon introduces what follows, so `// Options:` stays apart from the line below it
  if (before.endsWith(':')) {
    return false
  }

  // House comments often drop the final full stop, so a capital after no stop is a new comment
  return !(CAPITALIZED_WORD.test(after) && !/[.,;!?)]$/.test(before))
}

/**
 * Fills `words` into lines of at most `width`, and never leaves one short word on the last.
 */
function fillWords(words: string[], width: number): string[] {
  const lines: string[] = []
  let current = ''

  for (const word of words) {
    if (current === '') {
      current = word
    } else if (current.length + 1 + word.length <= width) {
      current += ` ${word}`
    } else {
      lines.push(current)
      current = word
    }
  }
  lines.push(current)

  const lastWords = listWords(current)
  const previousWords = listWords(lines.at(-2) ?? '')
  const moved = previousWords.at(-1) ?? ''
  if (
    lastWords.length === 1 &&
    current.length < SHORT_LAST_WORD_LENGTH &&
    previousWords.length > 2 &&
    moved.length + 1 + current.length <= width
  ) {
    lines[lines.length - 2] = previousWords.slice(0, -1).join(' ')
    lines[lines.length - 1] = `${moved} ${current}`
  }

  return lines
}

/**
 * Plans the fill of `lines`, which hold comment text without its prefix. A line past `max`
 * pulls in the rest of its paragraph and the whole run repacks. A line within `max` moves only
 * as part of such a run.
 */
export function planFill(
  lines: string[],
  prefixLength: number,
  max: number,
  isCode: (trimmed: string) => boolean = isCodeLike,
): FillPlan {
  const plan: FillPlan = { edits: [], unfixable: [] }
  let isInsideFence = false

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!
    const trimmed = line.trim()
    if (FENCE.test(trimmed)) {
      isInsideFence = !isInsideFence
      continue
    }
    // A word with no space in it, such as a URL, gives a reader nothing to shorten
    if (isInsideFence || prefixLength + line.length <= max || !/\s/.test(trimmed)) {
      continue
    }
    if (isUnwrappable(trimmed, isCode)) {
      plan.unfixable.push(index)
      continue
    }

    const lead = /^\s*/.exec(line)![0]
    const marker = LIST_MARKER.exec(trimmed)?.[0] ?? ''
    const hang = lead + ' '.repeat(marker.length)
    const width = max - prefixLength - hang.length
    const words = listWords(trimmed.slice(marker.length))
    const tooLongWord = words.find((word) => word.length > width)
    // A line holding a word too long for any line, such as a URL, stays whole
    if (tooLongWord) {
      if (/\s/.test(tooLongWord)) {
        plan.unfixable.push(index)
      }
      continue
    }

    let last = index
    while (
      last + 1 < lines.length &&
      continuesParagraph(lines[last]!, lines[last + 1]!, hang, isCode) &&
      listWords(lines[last + 1]!).every((word) => word.length <= width)
    ) {
      last++
      words.push(...listWords(lines[last]!))
    }

    const filled = fillWords(words, width).map((text, position) =>
      position === 0 ? `${lead}${marker}${text}` : `${hang}${text}`,
    )
    plan.edits.push({ first: index, last, lines: filled })
    index = last
  }

  return plan
}

function applyFillEdits(lines: string[], edits: FillEdit[]): string[] {
  const output = [...lines]
  for (const edit of [...edits].reverse()) {
    output.splice(edit.first, edit.last - edit.first + 1, ...edit.lines)
  }

  return output
}

/** Drops blank lines at both ends of a body, which the comment's own shape replaces. */
function trimBody(body: CommentBody): CommentBody {
  let start = 0
  let end = body.lines.length
  while (start < end && body.lines[start] === '') {
    start++
  }

  while (end > start && body.lines[end - 1] === '') {
    end--
  }

  return { lines: body.lines.slice(start, end), origin: body.origin.slice(start, end) }
}

/** Strips the shared indent of `rawLines`, keeping any indent a line holds beyond it. */
function dedentLines(rawLines: string[]): string[] {
  const indents = rawLines
    .filter((line) => line.trim() !== '')
    .map((line) => /^\s*/.exec(line)![0].length)
  const shared = indents.length > 0 ? Math.min(...indents) : 0

  return rawLines.map((line) => line.slice(shared))
}

/** Lists a comment's lines that pass `max`, for a comment nothing here can rewrite. */
function findOverflowingLines(
  site: CommentSite,
  messageId: CommentMessageId,
): CommentFinding[] {
  return site.text
    .split(/\r?\n/)
    .flatMap((line, index) =>
      (index === 0 ? site.startColumn : 0) + line.length > site.max
        ? [{ messageId, line: index, lastLine: index }]
        : [],
    )
}

/** Whether the comment passes `max` as written and all of `rendered` fits within it. */
function isGainingFit(site: CommentSite, rendered: string): boolean {
  return (
    findOverflowingLines(site, 'tooLong').length > 0 &&
    rendered.split('\n').every((line) => line.length <= site.max)
  )
}

function isCommentDirective(value: string, isLineComment: boolean): boolean {
  const trimmed = value.trimStart()
  if (DIRECTIVE.test(trimmed)) {
    return true
  }

  // TypeScript reads a block's last line as a directive, which a new `*/` line breaks
  return (
    !isLineComment &&
    (BLOCK_DIRECTIVE.test(trimmed) || TS_LAST_LINE_DIRECTIVE.test(value.split('\n').at(-1)!))
  )
}

/** Whether a line comment is a directive, which never joins or wraps. */
export function isLineDirective(value: string): boolean {
  return isCommentDirective(value, true)
}

/** Whether a block comment is a directive, which stays as written. */
export function isBlockDirective(value: string): boolean {
  return isCommentDirective(value, false)
}

/** Whether a line comment stays out of every report, as `///` and a source map URL do. */
export function isIgnoredLineComment(value: string): boolean {
  return value.startsWith('/') || SOURCE_MAP.test(value.trimStart())
}

/** Whether a block decorates with a ruler in its first or last line, as `/*----` does. */
function hasRulerBorder(value: string): boolean {
  const rawLines = value.split(/\r?\n/)
  const first = rawLines[0]!.trim()
  const last = rawLines
    .at(-1)!
    .replace(/^\s*\*/, '')
    .trim()

  return RULER.test(first) || (rawLines.length > 1 && RULER.test(last))
}

/**
 * Reads the text lines of a `/*` block, or `undefined` for lines that only partly carry a `*`
 * or hold `*foo`, since then a star can be a bullet, a prefix or emphasis and only a person
 * can tell.
 */
function parseBlockBody(value: string): (CommentBody & { isBare: boolean }) | undefined {
  const rawLines = value.split(/\r?\n/)
  const first = rawLines[0]!.trim()
  const rest = rawLines.slice(1)
  const hasCloserLine = rest.length > 0 && /^\s*(?:\*+\s*)?$/.test(rest.at(-1)!)
  const interior = hasCloserLine ? rest.slice(0, -1) : rest
  const filled = interior.filter((line) => line.trim() !== '')
  const starredCount = filled.filter((line) => /^\s*\*(?=\s|$)/.test(line)).length
  const isStarAmbiguous = filled.some((line) => /^\s*\*(?![\s*]|$)/.test(line))
  if (isStarAmbiguous || (starredCount > 0 && starredCount < filled.length)) {
    return undefined
  }

  const isBare = starredCount === 0
  const lines = isBare
    ? dedentLines(interior)
    : interior.map((line) => line.replace(/^\s*\*[ \t]?/, ''))
  const body = trimBody({
    lines: [first, ...lines].map((line) => line.trimEnd()),
    origin: rawLines.map((_, index) => index),
  })

  return { ...body, isBare }
}

function renderBlock(lines: string[], indent: string): string {
  const inner = lines.map((line) => (line === '' ? `${indent} *` : `${indent} * ${line}`))
  return ['/*', ...inner, `${indent} */`].join('\n')
}

/**
 * Judges one `/*` comment, given as a JS, TS or CSS comment's whole text. A `/*!` banner and
 * any directive are never rewritten, because a tool reads them as they stand.
 */
export function formatBlockComment(site: CommentSite): CommentFinding[] {
  const { text, indent, max, nl } = site
  // A tolerant CSS parse ends an unclosed comment at the end of the file, with no `*/`
  // to strip
  if (text.length < 4 || !text.endsWith('*/')) {
    return []
  }
  const value = text.slice(2, -2)
  if (value.startsWith('!') || SOURCE_MAP.test(value.trimStart())) {
    return []
  }
  // A `/**` in CSS has no JSDoc rule, and its stars are not this shape's prefix
  if (value.startsWith('*')) {
    return findOverflowingLines(site, 'cannotWrap')
  }
  if (isCommentDirective(value, false)) {
    return findOverflowingLines(site, 'directiveTooLong')
  }
  if (typeof indent !== 'string' || hasRulerBorder(value)) {
    return findOverflowingLines(site, 'cannotWrap')
  }

  const body = parseBlockBody(value)
  const lastLine = text.split('\n').length - 1
  if (!body) {
    return [{ messageId: 'shape', line: 0, lastLine }]
  }
  // Star prefixes get in the way of uncommenting, so bare commented-out code keeps its shape
  if (
    body.lines.length === 0 ||
    (body.isBare && body.lines.some((line) => isCodeLike(line.trim())))
  ) {
    return findOverflowingLines(site, 'cannotWrap')
  }

  const plan = planFill(body.lines, indent.length + 3, max)
  const findings: CommentFinding[] = plan.unfixable.map((index) => ({
    messageId: 'cannotWrap',
    line: body.origin[index]!,
    lastLine: body.origin[index]!,
  }))
  const isMultiline = lastLine > 0
  const current = text.replaceAll('\r\n', '\n')
  const rendered = renderBlock(applyFillEdits(body.lines, plan.edits), indent)
  const firstEdit = plan.edits[0]
  const lastEdit = plan.edits.at(-1)
  if (rendered === current || (!isMultiline && !firstEdit && !isGainingFit(site, rendered))) {
    return findings
  }

  const isShapeReport = isMultiline && renderBlock(body.lines, indent) !== current

  return [
    {
      messageId: isShapeReport ? 'shape' : 'tooLong',
      line: isShapeReport || !firstEdit ? 0 : body.origin[firstEdit.first]!,
      lastLine: isShapeReport || !lastEdit ? lastLine : body.origin[lastEdit.last]!,
      replacement: rendered.replaceAll('\n', nl),
    },
    ...findings,
  ]
}

/**
 * Judges one `<!-- -->` comment. It rewrites a comment only when a line passes the limit, to
 * `<!--`, indented text and `-->`, because no other formatter owns template comment shape.
 */
export function formatHtmlComment(site: CommentSite): CommentFinding[] {
  const { text, indent, max, nl } = site
  const value = text.slice(4, -3)
  const trimmed = value.trimStart()
  if (trimmed.startsWith('!') || trimmed.startsWith('-') || /^\[if\b/.test(trimmed)) {
    return []
  }
  if (findOverflowingLines(site, 'tooLong').length === 0) {
    return []
  }
  const rawLines = value.split(/\r?\n/)
  // A new line inside commented-out markup garbles an attribute value once uncommented, and a
  // tag that only a line of prose names, as `the <slot> element` does, wraps as one word
  if (rawLines.some((line) => /^<\/?[a-z]|(?:^|\s)[:@#\w.[\]-]+=["']/i.test(line.trim()))) {
    return findOverflowingLines(site, 'cannotWrap')
  }
  if (isCommentDirective(value, false)) {
    return findOverflowingLines(site, 'directiveTooLong')
  }
  if (typeof indent !== 'string') {
    return findOverflowingLines(site, 'cannotWrap')
  }

  const body = trimBody({
    lines: [rawLines[0]!.trim(), ...dedentLines(rawLines.slice(1))].map((line) =>
      line.trimEnd(),
    ),
    origin: rawLines.map((_, index) => index),
  })

  const plan = planFill(body.lines, indent.length + 2, max, isTemplateCodeLike)
  const findings: CommentFinding[] = plan.unfixable.map((index) => ({
    messageId: 'cannotWrap',
    line: body.origin[index]!,
    lastLine: body.origin[index]!,
  }))
  const inner = applyFillEdits(body.lines, plan.edits).map((line) =>
    line === '' ? '' : `${indent}  ${line}`,
  )
  const rendered = ['<!--', ...inner, `${indent}-->`].join('\n')
  const firstEdit = plan.edits[0]
  const lastEdit = plan.edits.at(-1)
  if (!firstEdit && !isGainingFit(site, rendered)) {
    return findings
  }

  return [
    {
      messageId: 'tooLong',
      line: firstEdit ? body.origin[firstEdit.first]! : 0,
      lastLine: lastEdit ? body.origin[lastEdit.last]! : text.split('\n').length - 1,
      replacement: rendered.replaceAll('\n', nl),
    },
    ...findings,
  ]
}

/**
 * The indent before the comment at `[start, end)` of `text`, or `undefined` when code shares
 * its first or last line.
 */
export function findCommentIndent(
  text: string,
  start: number,
  end: number,
): string | undefined {
  let lineStart = start
  while (lineStart > 0 && /[^\S\r\n]/.test(text[lineStart - 1]!)) {
    lineStart--
  }

  let lineEnd = end
  while (lineEnd < text.length && /[^\S\r\n]/.test(text[lineEnd]!)) {
    lineEnd++
  }
  const isAlone =
    /^[\r\n]?$/.test(text.charAt(lineStart - 1)) && /^[\r\n]?$/.test(text.charAt(lineEnd))

  return isAlone ? text.slice(lineStart, start) : undefined
}

/** Reports `findings` on the comment at `range`, whose first line is `startLine`. */
export function reportCommentFindings(
  context: Rule.RuleContext,
  findings: CommentFinding[],
  site: {
    range: [number, number]
    startLine: number
    /** 1 for a language that counts columns from 1, as CSS does. */
    columnStart: number
    lines: readonly string[]
    max: number
  },
): void {
  for (const finding of findings) {
    const line = site.startLine + finding.line
    const lastLine = site.startLine + finding.lastLine
    const { replacement } = finding

    context.report({
      loc: {
        start: { line, column: site.columnStart },
        end: {
          line: lastLine,
          column: site.columnStart + (site.lines[lastLine - 1]?.length ?? 0),
        },
      },
      messageId: finding.messageId,
      data: { max: String(site.max) },
      ...(replacement
        ? { fix: (fixer: Rule.RuleFixer) => fixer.replaceTextRange(site.range, replacement) }
        : {}),
    })
  }
}
