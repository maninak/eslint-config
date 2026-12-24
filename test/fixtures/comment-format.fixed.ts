// Input for `maninak/comment-format`. The expected output is comment-format.fixed.ts.

// @case fill-from-long-line
// A short line above the long one stays exactly as written, whatever room it has left.
// This line runs past the ninety-five column limit, so it fills with the rest of its
// paragraph, down to the end, and the text flows into the line below.
export const a1 = 1

// @case within-limit-reflows-nothing
// This paragraph has a short line,
// and another short line that a fill would have joined to the one above it, in the limit.
export const a2 = 1

// @case no-lone-short-word
// A walk on from a held picture keeps its full deadline, so held-down keys never freeze
// the view
export const a3 = 1

// @case long-token-may-sit-alone
// Core keys every mark's heads by the full namespaced ref and looks them up by that one
// string, `refs/namespaces/<nid>/refs/heads/<branch>`
export const a4 = 1

// @case stop-at-capital-after-no-stop
// This one-sentence comment runs past the ninety-five column limit and it carries no
// final stop
// One repo mark stands for the whole group
export const a5 = 1

// @case stop-at-colon
// Everything this block of options controls is listed below, and the list runs past the
// limit, as:
// the first option, written in lower case
export const a6 = 1

// @case sentences-side-by-side
// The first sentence ends here. The second sentence runs past the limit and carries on a good
// while. The third sentence joins it on the same line.
export const a7 = 1

// @case stop-at-blank-comment-line
// This paragraph runs past the ninety-five column limit by a good number of words, so
// it fills.
//
// The paragraph below the blank comment line stays where it is.
export const a8 = 1

// @case list-item-hangs
// - This bullet runs past the ninety-five column limit, so its overflow hangs under its text
//   and takes the hanging line along with it.
// - The next bullet stays where it is.
export const a9 = 1

// @case stop-at-tag-todo-and-fence
// This paragraph runs past the ninety-five column limit by a good number of words, so
// it wraps.
// TODO: the marker keeps its own line.
// This paragraph runs past the ninety-five column limit by a good number of words, so
// it wraps.
// @see the tag keeps its own line.
// This paragraph runs past the ninety-five column limit by a good number of words, so
// it wraps.
// ```
// const longFencedLine = callTheFunction(withItsArgument, andAnother, andOneMore, andOneMoreStill)
// ```
export const a10 = 1

// @case spans-stay-whole
// This line reaches for the column limit and then holds a span of code,
// `a span of inline code`. This line reaches for the column limit and then holds a brace span,
// { foo: 1, bar: { baz: 2 } }.
export const a11 = 1

// @case commented-out-code-stops
// This paragraph runs past the ninety-five column limit by a good number of words, so
// it wraps.
// const stopped = true
export const a12 = 1

/*
 * @case block-fills
 * This block line runs past the ninety-five column limit, so it fills with the rest of its
 * text paragraph down to the end, and the text flows along.
 *
 * The next paragraph stays.
 */
export const a13 = 1

// @case bare-block-takes-the-shape
/*
 * A bare block keeps its words and its relative indent
 *   such as this nested line
 */
export const a14 = 1

// @case text-on-the-opener-and-closer
/*
 * Text on the opener
 * and text on the closer
 */
export const a15 = 1

// @case short-block-never-collapses
/*
 * A short multi-line block
 */
export const a16 = 1

// @case one-line-block-expands
/*
 * A one-line block alone on its line runs past the ninety-five column limit, so it takes
 * the shape.
 */
export const a17 = 1

// @case one-line-block-fits-once-expanded
/*
 * This one-line block passes the limit as written and fits on one line of the block
 * shape, yes.
 */
export const a33 = 1

// @case one-line-block-within-limit-stays
/* A short one-line block */
export const a18 = 1

// @case indented-comments
export function indented(): void {
  // This indented comment runs past the ninety-five column limit by a word or two more,
  // all told.
  /*
   * This indented block runs past the ninety-five column limit by a word or two more,
   * all told.
   */
}

// @case bare-commented-out-code-keeps-shape
/*
const kept = true
if (kept) {
}
*/
export const a19 = 1

// @case banner-stays
/*! A banner keeps its exact shape, however long it runs, and past the ninety-five column limit too. */
/*! Multi-line banner
    with no stars
*/
export const a20 = 1

// @case eslint-directives-stay
/* eslint-disable
  no-console,
  no-alert
*/
/* eslint-enable no-console, no-alert */
/* global firstGlobal
   secondGlobal */
/* global thirdGlobal fourthGlobal:writable
   fifthGlobal */
/* global größe
   sixthGlobal, */
/* exported "firstExported",
   "secondExported" */
/* eslint
  "no-console": "off",
  'no-alert': 'off' */
/* eslint { 'no-console': 'off',
  'no-alert': 'off' } */
export const a21 = 1

// @case tool-directives-stay
// @ts-expect-error a directive stays on its line
// eslint-disable-next-line no-console
// prettier-ignore
/// <reference path="a-triple-slash-line-stays-on-its-line-past-the-ninety-five-column-limit-too.d.ts" />
export const a22 = (1).foo

// @case line-next-to-directive-never-joins
// This prose line runs past the ninety-five column limit by a good number of words, so
// it wraps.
// eslint-disable-next-line no-console
export const a23 = 1

// @case url-silent
// https://example.com/a/really/long/path/segment/with/no/spaces/at/all/that/cannot/wrap/in/any/way/at/all
export const a24 = 1

// @case long-line-directive-reports
// eslint-disable-next-line no-console, no-alert, no-debugger -- this reason runs past the column limit
export const a25 = 1

// @case long-block-directive-reports
/* eslint-disable no-console, no-alert, no-debugger, no-var, no-eval, no-labels, no-new, no-with, no-void */
export const a26 = 1

// @case trailing-reports
export const a27 = 1 // This trailing comment runs past the ninety-five column limit by a few more

// @case table-reports
// | a table row that runs past the ninety-five column limit | with a long second column in it too |
export const a28 = 1

// @case code-reports
// const longCommentedOutLine = callTheFunction(withItsArgument, andAnother, andOneMore, andStillMore)
export const a29 = 1

// @case arrow-reports
// This line holds the house arrow --> so a person shortens it, because it runs past the column limit
export const a30 = 1

// @case long-span-reports
// `a span of inline code that is far too long to fit on any single line of a comment under the limit`
export const a31 = 1

// @case mixed-stars-report
/*
 * A star on this line
 but no star on this line
 */
export const a32 = 1

// @case emphasis-star-reports
/*
  *emphasis* opens this line
  *and* this one
*/
export const a33 = 1

// @case ruler-border-stays
/*-------------------
  A decorated section
  -------------------*/
export const a34 = 1

// @case wrap-would-form-a-directive
// this comment explains the check below and how a reader can quiet it for one eslint-disable-next-line and more words
export const a35 = 1

// @case wrap-would-form-a-ts-directive
// this comment explains the check below and how a reader can quiet it for one line @ts-expect-error and more words
export const a36 = 1

// @case ts-directive-on-last-block-line
/* why this stays
 @ts-expect-error */
export const a37 = 1
