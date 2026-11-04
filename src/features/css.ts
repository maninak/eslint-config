/* CSS linting with `@eslint/css`. This module imports `./tailwind.js`, never the reverse. */

import type { TypedFlatConfigItem } from '@antfu/eslint-config'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { GLOB_CSS, GLOB_VUE } from '@antfu/eslint-config'
import { maninakPlugin } from '../plugin.js'
import { findProjectCssFiles, interopDefault } from '../utils.js'
import {
  findTailwindEntryPoints,
  isTailwindInConsumerDeps,
  resolveTailwindInstall,
  TAILWIND_CONFIG_NAMES,
} from './tailwind.js'

/** Which Tailwind dialect this project's CSS is written in, or `undefined` for plain CSS. */

export function detectTailwindCssDialect(): 'tailwind3' | 'tailwind4' | undefined {
  const root = process.cwd()

  /*
   * A file importing Tailwind whole is v4 syntax by definition, installed or not. The stock
   * parser fails fatally on its at-rules, so the file contents outrank what resolves.
   */
  if (findTailwindEntryPoints(root).length > 0) {
    return 'tailwind4'
  }
  if (!isTailwindInConsumerDeps()) {
    return undefined
  }

  const major = resolveTailwindInstall()?.major
  if (major !== undefined) {
    return major <= 3 ? 'tailwind3' : 'tailwind4'
  }

  /*
   * Nothing installed to ask, so fall back to the shape of the project. A `tailwind.config.js`
   * with no v4 entry point is the v3 layout. Anything else is likelier v4, which is current.
   */
  const hasV3Config = TAILWIND_CONFIG_NAMES.some((name) => existsSync(path.join(root, name)))

  return hasV3Config ? 'tailwind3' : 'tailwind4'
}

/**
 * How the CSS rules should be tuned. Given nothing, they run with `use-baseline` at its own
 * default, which is the conservative choice.
 */
export interface CssOptions {
  /**
   * How new a CSS feature may be before `css/use-baseline` objects to it.
   *
   * `'widely'` (the default) means available across the major engines for 30 months, which is
   * what a site with a long browser tail wants. `'newly'` means available everywhere but only
   * recently, which is what an app targeting current browsers wants, since it stops the rule
   * reporting things like `anchor-name` and `field-sizing` that are perfectly safe there.
   */
  available?: 'widely' | 'newly'
}

/**
 * Builds the CSS blocks: `@eslint/css`'s `recommended` set over `.css` files, taught the
 * Tailwind dialect when this project uses Tailwind.
 *
 * The coverage is standalone `.css` only, because `@eslint/css` has no processor for an SFC's
 * `<style>` block, and pointed at a `.vue` file it fails on the `<template>` with "Selector is
 * expected". A Vue app's scoped styles stay with `eslint-plugin-vue-scoped-css`.
 *
 * @param options How strict `use-baseline` should be. See {@link CssOptions}.
 * @param dialect Tailwind dialect this project's CSS is written in, or `undefined` for plain
 * CSS.
 * @param printWidth The column limit for `maninak/css-comment-format`.
 */
async function buildCssBlocks(
  options: CssOptions,
  dialect: 'tailwind3' | 'tailwind4' | undefined,
  printWidth: number,
): Promise<TypedFlatConfigItem[]> {
  const { available = 'widely' } = options

  // The plugin is imported lazily, so only a consumer who has CSS pays its ~73ms load
  const pluginCss = interopDefault(await import('@eslint/css'))

  /*
   * The stock parser rejects Tailwind's at-rules, so a v4 entry point dies on
   * `@custom-variant dark (&:where(.dark, .dark *))` at parse time, taking every rule in that
   * file down with it. `tailwind-csstree` teaches the parser the dialect.
   */
  const customSyntax = dialect ? (await import('tailwind-csstree'))[dialect] : undefined

  const recommended = pluginCss.configs.recommended as { rules: Record<string, unknown> }

  return [
    {
      name: 'maninak/css',
      files: [GLOB_CSS],
      // antfu's Vue processor hands each SFC `<style>` block over as a virtual `.css` file
      ignores: [`${GLOB_VUE}/**`],
      language: 'css/css',
      /*
       * Tolerant parsing, because these rules are on by DEFAULT, and in strict mode one
       * stylesheet using PostCSS plugins, CSS modules or another extension is a fatal parse
       * error that reports nothing else. Recoverable errors are ones browsers fix anyway.
       */
      languageOptions: {
        tolerant: true,
        ...(customSyntax ? { customSyntax } : {}),
      },
      plugins: { css: pluginCss, maninak: maninakPlugin },
      rules: {
        // `recommended` ships everything as an error, and this preset reports without blocking
        ...Object.fromEntries(Object.keys(recommended.rules).map((rule) => [rule, 'warn'])),
        'css/use-baseline': ['warn', { available }],
        'maninak/css-comment-format': ['warn', { maxColumns: printWidth }],

        /*
         * A stylesheet that reads `var(--token)` cannot prove the token exists, because the
         * file defining it is linted alone. Left on, the rule reports every cross-file design
         * token (116 of 116 findings on one real Tailwind repo, none of them a defect).
         */
        'css/no-invalid-properties': ['warn', { allowUnknownVariables: true }],

        /*
         * Under `tailwind-csstree` this rule misreads ordinary Tailwind, calling a functional
         * `@utility tab-*` an invalid prelude and `--value()` / `--theme()` invalid values,
         * still on @eslint/css 2.0.1 with tailwind-csstree 0.4.1. Revisit when either one
         * learns Tailwind's functional utilities.
         */
        ...(customSyntax ? { 'css/no-invalid-at-rules': 'off' } : {}),
      },
    },
  ] as TypedFlatConfigItem[]
}

/**
 * The CSS blocks, or none when `option` is `false`, or is unset and the project owns no `.css`
 * file.
 */
export async function resolveCssBlocks(
  option: boolean | CssOptions | undefined,
  printWidth: number,
): Promise<TypedFlatConfigItem[]> {
  if (option === false) {
    return []
  }
  // A repo with no CSS skips the plugin load, and the scan is shared with theme detection
  if (!option && findProjectCssFiles(process.cwd()).length === 0) {
    return []
  }

  return await buildCssBlocks(
    option === true || !option ? {} : option,
    detectTailwindCssDialect(),
    printWidth,
  )
}
