import type { Config as PrettierConfig } from 'prettier'

/**
 * The preset's Prettier options, published as `@maninak/eslint-config/prettier` so that the
 * Prettier binary and editor integrations format files the way ESLint expects them.
 */
const prettierConfig: PrettierConfig = {
  printWidth: 95,
  useTabs: false,
  tabWidth: 2,
  semi: false,
  singleQuote: true,
  trailingComma: 'all',
  quoteProps: 'consistent',
  arrowParens: 'always',
  htmlWhitespaceSensitivity: 'css',
  /*
   * Markdown prose is soft-wrapped: one source line per paragraph, list item or blockquote,
   * however long. The reader's client wraps to the reader's width, and hard wrapping turns a
   * three-word edit into a reflow of every line after it. Prettier's own default is
   * `preserve`, which enforces nothing and lets a hand-wrapped paragraph drift out of shape
   * with every edit.
   *
   * Tables are governed differently: a row is already one line, so what changes is padding.
   * One wider than `printWidth` loses its column alignment, since it cannot be aligned inside
   * the line budget anyway; a narrower one keeps it.
   */
  proseWrap: 'never',
}

export default prettierConfig
