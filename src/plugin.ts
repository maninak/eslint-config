import type { ESLint } from 'eslint'
import { createRequire } from 'node:module'
import commentFormat from './rules/comment-format.js'
import compactReturn from './rules/compact-return.js'
import cssCommentFormat from './rules/css-comment-format.js'
import fileHeaderMaxLines from './rules/file-header-max-lines.js'
import jsdocMaxLen from './rules/jsdoc-max-len.js'
import jsdocOneline from './rules/jsdoc-oneline.js'
import noExtraBooleanCast from './rules/no-extra-boolean-cast.js'
import noNullishComparison from './rules/no-nullish-comparison.js'
import noUnusedTemplateDirective from './rules/no-unused-template-directive.js'
import preferConciseAsyncArrow from './rules/prefer-concise-async-arrow.js'

/**
 * Every custom rule, as the one object registered under the `maninak` key. Flat config rejects
 * two distinct objects under one key, so a block that needs a custom rule registers this one.
 */
export const maninakPlugin: ESLint.Plugin = {
  /*
   * ESLint's `--cache` keys on a plugin's name and version, so without them a release that
   * only changes rule code would leave stale results. `../package.json` resolves from `src`
   * and `dist`.
   */
  meta: {
    name: '@maninak/eslint-config',
    version: (createRequire(import.meta.url)('../package.json') as { version: string })
      .version,
  },
  rules: {
    'prefer-concise-async-arrow': preferConciseAsyncArrow,
    'compact-return': compactReturn,
    'comment-format': commentFormat,
    'css-comment-format': cssCommentFormat,
    'file-header-max-lines': fileHeaderMaxLines,
    'jsdoc-oneline': jsdocOneline,
    'jsdoc-max-len': jsdocMaxLen,
    'no-extra-boolean-cast': noExtraBooleanCast,
    'no-nullish-comparison': noNullishComparison,
    'no-unused-template-directive': noUnusedTemplateDirective,
  },
}
