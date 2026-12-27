import type { Rule } from 'eslint'

// Global, because the wrapped rule outlives a reload of this module, as in `patch-antfu.ts`
const CHECKED_FILES = Symbol.for('@maninak/eslint-config:template-directive-files')
const shared = globalThis as { [CHECKED_FILES]?: WeakSet<object> }

/** The files this rule ran on, by their source code object, which every rule shares. */
const checkedFiles = (shared[CHECKED_FILES] ??= new WeakSet())

/**
 * The ESLint setting that marks files this preset configures, since another config in the same
 * process may use `vue/comment-directive` its own way.
 */
export const TEMPLATE_DIRECTIVES_SETTING = 'maninak/template-directives'

/** Whether this preset configures the file `context` lints, and its rule did not run on it. */
export function isTemplateDirectiveCheckOff(context: Rule.RuleContext): boolean {
  return Boolean(
    context.settings[TEMPLATE_DIRECTIVES_SETTING] && !checkedFiles.has(context.sourceCode),
  )
}

/**
 * Turns on the report of disable comments in a Vue `<template>` that disable nothing, or that
 * name a rule that does not exist.
 *
 * `vue/comment-directive` does the reporting, since only it knows which comments were used. It
 * must be an error, or `--quiet` would skip it and undo every disable comment in a template.
 * But `--quiet` also skips the rules that warn, so the comments for those look unused. This
 * rule warns too, so where it did not run, `patch-antfu.ts` drops the reports.
 */
const rule: Rule.RuleModule = {
  meta: {
    type: 'suggestion',
    docs: {
      description: 'Report disable comments in a Vue `<template>` that disable nothing',
      url: 'https://github.com/maninak/eslint-config#disable-comments-in-vue-templates',
    },
    schema: [],
  },
  create(context) {
    checkedFiles.add(context.sourceCode)
    return {}
  },
}

export default rule
