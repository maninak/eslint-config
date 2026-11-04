import type { ESLint } from 'eslint'
import commentFormat from './rules/comment-format.js'
import compactReturn from './rules/compact-return.js'
import cssCommentFormat from './rules/css-comment-format.js'
import jsdocMaxLen from './rules/jsdoc-max-len.js'
import jsdocOneline from './rules/jsdoc-oneline.js'
import noNullishComparison from './rules/no-nullish-comparison.js'
import preferConciseAsyncArrow from './rules/prefer-concise-async-arrow.js'

/**
 * Every custom rule, as the one object registered under the `maninak` key. Flat config rejects
 * two distinct objects under one key, so a block that needs a custom rule registers this one.
 */
export const maninakPlugin: ESLint.Plugin = {
  rules: {
    'prefer-concise-async-arrow': preferConciseAsyncArrow,
    'compact-return': compactReturn,
    'comment-format': commentFormat,
    'css-comment-format': cssCommentFormat,
    'jsdoc-oneline': jsdocOneline,
    'jsdoc-max-len': jsdocMaxLen,
    'no-nullish-comparison': noNullishComparison,
  },
}
