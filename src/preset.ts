import type antfu from '@antfu/eslint-config'
import type { TypedFlatConfigItem } from '@antfu/eslint-config'
import type { Rule } from 'eslint'
import type { Config as PrettierConfig } from 'prettier'
import { GLOB_CSS, GLOB_SVELTE, GLOB_TESTS, GLOB_TOML, GLOB_VUE } from '@antfu/eslint-config'
import pluginStylistic from '@stylistic/eslint-plugin'
import configPrettier from 'eslint-config-prettier'
import pluginJasmine from 'eslint-plugin-jasmine'
import pluginPrettier from 'eslint-plugin-prettier'
import { buildSortImportsOptions, SORT_IMPORTS_SEVERITY } from './features/sort-imports.js'
import { maninakPlugin } from './plugin.js'
import prettierConfig from './prettier.js'
import { TEMPLATE_DIRECTIVES_SETTING } from './rules/no-unused-template-directive.js'
import {
  getConsumerVueVersion,
  interopDefault,
  isInConsumerDeps,
  isVueAtLeast,
} from './utils.js'

const prettier = interopDefault(pluginPrettier)

/*
 * `eslint-plugin-prettier` types `configs` as a generic ESLint config map, so the recommended
 * entry's `rules` is not reachable through it.
 */
const prettierRecommendedRules = (
  prettier.configs?.['recommended'] as { rules?: Record<string, unknown> } | undefined
)?.rules

const prettierRulesFixingConflictsWithEslint = {
  ...interopDefault(configPrettier).rules,
}
delete prettierRulesFixingConflictsWithEslint['vue/html-self-closing']
/*
 * `curly` is in eslint-config-prettier's list for its `multi-line` and `multi-or-nest` forms,
 * which fight prettier over braces. The `all` form does not, and this disable, spread into a
 * LATER block than `curly: 'all'`, would silently switch braces off for every linted file.
 */
delete prettierRulesFixingConflictsWithEslint['curly']

/** Hands every rule of `plugin` a context that still has `getSourceCode()`. */
function restoreGetSourceCode<T extends { rules: Record<string, Rule.RuleModule> }>(
  plugin: T,
): T {
  /*
   * ESLint 10 removed the method, and `eslint-plugin-prettier-vue@5.0.0` calls it whenever
   * Prettier finds a difference, so an unformatted `.vue` file throws a `TypeError`. The fix
   * lives here, since upstream has not released since 2023 and `pnpm patch` would not reach
   * consumers. Revisit when the plugin reads `context.sourceCode`.
   */
  const rules = Object.fromEntries(
    Object.entries(plugin.rules).map(([name, rule]) => [
      name,
      {
        ...rule,
        create: (context: Rule.RuleContext) =>
          rule.create(
            Object.create(context, {
              getSourceCode: { value: () => context.sourceCode },
            }) as Rule.RuleContext,
          ),
      },
    ]),
  )

  return { ...plugin, rules }
}

/**
 * Merges the consumer's `prettier` option over the preset's Prettier options.
 *
 * Drops `plugins` and `parser`, and skips keys set to `undefined` so they cannot erase a
 * preset value. Warns about any `overrides` entry setting an option the result carries, since
 * a config file's `overrides` lose to these options and an inline one is ignored.
 */
export function mergePrettierOptions(consumerOptions: PrettierConfig = {}): PrettierConfig {
  // Both prettier plugins hand these options to a worker thread, which a plugin object cannot
  // cross into, and the resolved config file already supplies `plugins` and `parser`
  const { overrides = [], plugins: _plugins, parser: _parser, ...rest } = consumerOptions
  const definedOptions = Object.fromEntries(
    Object.entries(rest).filter(([, value]) => value !== undefined),
  )
  const shadowedKeys = overrides
    .flatMap((override) => Object.keys(override.options ?? {}))
    .filter((key) => key in prettierConfig || key in definedOptions)
  if (shadowedKeys.length > 0) {
    console.warn(
      `[@maninak/eslint-config] ESLint cannot apply Prettier \`overrides\` to ` +
        `${[...new Set(shadowedKeys)].join(', ')}, because the preset passes those options for ` +
        `every file. Set them at the top level, or accept that ESLint formats every ` +
        `file with the top-level value.`,
    )
  }

  return { ...prettierConfig, ...definedOptions }
}

/**
 * Builds the maninak rule preset. Returns a tuple `[maninakOptionsForAntfu, ...flatBlocks]`,
 * whose first element is the options object passed to antfu's factory, and whose rest are
 * flat-config items appended after antfu has run.
 *
 * The gates that read the consumer's environment, like the Vue version and
 * `isInConsumerDeps('nuxt')`, evaluate on every call, which tests in other cwds rely on.
 */
export default async function buildPreset({
  prettierOptions,
  vueEnabled,
  scriptGlobs,
}: {
  prettierOptions: PrettierConfig
  vueEnabled: boolean
  /** The script files to lint, from `buildScriptGlobs`. */
  scriptGlobs: string[]
}): Promise<[NonNullable<Parameters<typeof antfu>['0']>, ...TypedFlatConfigItem[]]> {
  const resolvedVueVersion = getConsumerVueVersion()
  const printWidth = prettierOptions.printWidth!
  /*
   * Loaded only where Vue support is on, because these two cost ~290ms to import and a
   * repo without Vue never gets the blocks below that use them.
   */
  const pluginVueScopedCss = vueEnabled
    ? interopDefault(await import('eslint-plugin-vue-scoped-css'))
    : undefined
  // eslint-disable-next-line ts/no-unsafe-assignment
  const pluginPrettierVue = vueEnabled
    ? restoreGetSourceCode(
        interopDefault(interopDefault(await import('eslint-plugin-prettier-vue'))),
      )
    : undefined

  return [
    {
      ignores: ['static', '.*', '!.*.*', 'LICENCE', 'pnpm-workspace.yaml'],
      stylistic: false,
      typescript: {
        // Rules that do NOT require type information (applied to all TS files,
        // regardless of whether `tsconfigPath` is set by the consumer)
        overrides: {
          /*
           * Rules implemented by `@typescript-eslint` (exposed as `ts/` in antfu) follow.
           * ==================================================================================
           */

          // antfu bans `@ts-ignore` and `@ts-nocheck` outright. Each is sometimes the
          // pragmatic way out, so here all three need a reason instead.
          'ts/ban-ts-comment': [
            'error',
            {
              'ts-expect-error': 'allow-with-description',
              'ts-ignore': 'allow-with-description',
              'ts-nocheck': 'allow-with-description',
              'minimumDescriptionLength': 10,
            },
          ],

          // antfu default: ['error', 'type']. Maninak prefers interface for structural types.
          'ts/consistent-type-definitions': ['warn', 'interface'],

          // antfu default: off. Maninak enforces inline type imports.
          'ts/consistent-type-imports': [
            'warn',
            { disallowTypeAnnotations: false, fixStyle: 'inline-type-imports' },
          ],

          // antfu does not enforce a function style. Maninak prefers `function foo() {}` over
          // `const foo = () => {}` for top-level/named declarations.
          'func-style': ['warn', 'declaration', { allowArrowFunctions: false }],

          'no-nested-ternary': 'warn',
          'complexity': ['warn', { max: 25 }],

          'ts/no-explicit-any': 'warn', // antfu default: off
          'ts/no-extraneous-class': 'warn', // antfu default: off
          'ts/no-import-type-side-effects': 'warn', // antfu default: off
          'ts/unified-signatures': 'warn', // antfu default: off
          // antfu default: off. The unused-imports plugin owns unused variables.
          'ts/no-unused-vars': 'off',

          /*
           * Rules below have no antfu default (maninak additions)
           * ==================================================================================
           */

          'ts/array-type': ['warn', { default: 'array', readonly: 'array' }],
          'ts/explicit-member-accessibility': 'warn',
          'ts/prefer-for-of': 'warn',
          'ts/member-ordering': 'warn',
          'ts/no-inferrable-types': 'off',
          'ts/no-this-alias': 'off',
          'ts/naming-convention': [
            'warn',
            {
              selector: 'interface',
              format: ['PascalCase'],
              custom: { regex: '^I[A-Z]', match: false },
            },
            {
              selector: 'variable',
              format: ['camelCase', 'UPPER_CASE'],
              leadingUnderscore: 'allow',
              trailingUnderscore: 'allow',
            },
            { selector: 'typeLike', format: ['PascalCase'] },
          ],
          'ts/no-extra-non-null-assertion': 'warn',
          'ts/prefer-function-type': 'warn',

          // overrides to antfu's defaults
          'ts/consistent-type-assertions': [
            'warn',
            { assertionStyle: 'as', objectLiteralTypeAssertions: 'allow-as-parameter' },
          ],
        },

        overridesTypeAware: {
          // antfu default: error. This is off, because fire-and-forget (extension activation,
          // UI side effects) is common and legitimate, so the noise outweighs the catches.
          'ts/no-floating-promises': 'off',

          // antfu default: error
          'ts/promise-function-async': 'warn',

          // antfu default: error. Fixable, but the auto-fix often inserts noisy String()
          // conversions. It is downgraded to warn so the dev sees it and decides.
          'ts/restrict-template-expressions': 'warn',

          // antfu default: ['error', 'in-try-catch']. Maninak uses 'always' (always explicit
          // about async/await).
          'ts/return-await': ['warn', 'always'],

          // This is off, because the `allow*` options don't compose over union types, so
          // `if (!errorCode)` on `string | number | undefined` fires even with both nullable
          // options set
          'ts/strict-boolean-expressions': 'off',

          // Type-aware additions with no fixer, so error: each report is a bug or a type hole
          'ts/no-generated-empty-object-type': 'error',
          'ts/no-unsafe-enum-assignment': 'error',

          // Type-aware additions not in antfu's defaults, which warn
          'ts/require-array-sort-compare': 'warn',
          'ts/prefer-readonly': 'warn',
          'ts/no-unnecessary-qualifier': 'warn',
          'ts/no-duplicate-type-constituents': 'warn',
          // `ignoreArrowShorthand` permits the common `() => sideEffectReturningVoid()`
          // form (e.g. `{ dispose: () => watcher.close() }`), which is unambiguous
          'ts/no-confusing-void-expression': ['warn', { ignoreArrowShorthand: true }],
        },
      },
    },
    {
      rules: {
        // antfu's pnpm plugin enforces `shellEmulator: true` and `trustPolicy: "no-downgrade"`
        // via this rule. The trust-policy demand rejects legitimate dependency updates.
        'pnpm/yaml-enforce-settings': 'off',
        // antfu enables this for jsonc files. Key order in tsconfig.json (and similar) is
        // conventional and not alphabetical, and the rule fights that convention.
        'jsonc/sort-keys': 'off',
        // antfu default: ['error', 'top-level']. This is off, because it conflicts with the
        // inline type imports `ts/consistent-type-imports` enforces, AND with `sort-imports`,
        // which sorts top-level type imports as a separate group.
        'import/consistent-type-specifier-style': 'off',
      },
    },
    // Registered for every file, because a consumer's `rules` block with no `files` needs it
    { plugins: { maninak: maninakPlugin } },
    {
      /*
       * Every rule below reads a JavaScript AST or comment syntax, so the block is limited to
       * JS-family files. On TOML, `spaced-comment` reads a `#` line as an unbalanced block
       * comment. Markdown code fences keep these rules, as they lint as virtual JS/TS files.
       */
      files: scriptGlobs,
      plugins: {
        // antfu with `stylistic: false` does not register the @stylistic plugin, but
        // `style/member-delimiter-style` further below needs it
        style: interopDefault(pluginStylistic),
        maninak: maninakPlugin,
      },
      rules: {
        /*
         * Rules native to ESLint follow, antfu-overrides first then maninak additions
         * ====================================================================================
         */

        // overrides to antfu's defaults
        'no-console': ['warn', { allow: ['warn', 'error'] }],
        'no-unused-expressions': [
          'warn',
          {
            allowShortCircuit: true,
            allowTernary: true,
            allowTaggedTemplates: true,
            enforceForJSX: true,
          },
        ],
        // Disabling antfu/curly lets `curly: 'all'` win unopposed
        'antfu/curly': 'off',
        // Its fix turns `setTimeout(() => save(draft), 100)` into
        // `setTimeout(save, 100, draft)`, which reads `draft` when the timer is set, so a
        // later change to it is lost
        'e18e/prefer-timer-args': 'off',
        'curly': ['warn', 'all'],
        'no-debugger': 'warn',
        'prefer-const': ['warn', { destructuring: 'all', ignoreReadBeforeAssign: true }],
        'no-restricted-syntax': [
          'error',
          {
            selector: 'TSEnumDeclaration',
            message:
              "Don't declare enums. See alternative: https://twitter.com/maninak_/status/1448344698704343040",
          },
          // LabeledStatement and WithStatement are archaic and dangerous constructs
          'LabeledStatement',
          'WithStatement',
        ],

        // maninak additions follow
        // `maninak/no-extra-boolean-cast` is this rule minus the fixes TypeScript rejects
        'no-extra-boolean-cast': 'off',
        'maninak/no-extra-boolean-cast': 'warn',
        // `maninak/compact-return` owns blank lines before `return`, so padding-line must not
        // set them too, or the two fixers fight over compact two-statement bodies forever
        'maninak/compact-return': 'warn',
        'padding-line-between-statements': [
          'warn',
          { blankLine: 'always', prev: 'directive', next: '*' },
          { blankLine: 'always', prev: '*', next: 'multiline-block-like' },
          // Relax for co-located early return ifs
          { blankLine: 'any', prev: '*', next: 'if' },
          // Relax for co-located vars set by loops
          { blankLine: 'any', prev: 'singleline-let', next: 'multiline-block-like' },
          { blankLine: 'any', prev: 'singleline-const', next: 'for' },
          { blankLine: 'any', prev: 'singleline-const', next: 'while' },
          { blankLine: 'any', prev: 'singleline-const', next: 'do' },
          // Relax for a let/const/type/interface declared right above the function using it.
          // There is no STATEMENT_TYPE for type and interface declarations, so `prev: '*'`
          // allows everything...
          { blankLine: 'any', prev: '*', next: 'function' },
          // ...and these restore the blank line for the common cases
          { blankLine: 'always', prev: 'class', next: 'function' },
          { blankLine: 'always', prev: 'function', next: 'function' },
          { blankLine: 'always', prev: 'expression', next: 'function' },
          { blankLine: 'always', prev: 'multiline-expression', next: 'function' },
        ],
        'id-length': ['warn', { min: 2, max: 50, exceptions: ['i', 'j', 'x', 'y', 'z', '_'] }],
        'no-restricted-imports': [
          'error',
          {
            paths: [
              {
                name: 'lodash',
                message:
                  "Instead use `import [module] from 'lodash/[module]'`, or `import {[module]} from 'lodash-es'` (latter is preferable if possible).\nMore info: https://www.labnol.org/code/import-lodash-211117",
              },
            ],
          },
        ],
        'space-before-function-paren': [
          'warn',
          { anonymous: 'always', named: 'never', asyncArrow: 'always' },
        ],
        'prefer-exponentiation-operator': 'warn',
        'prefer-rest-params': 'warn',
        'prefer-spread': 'warn',
        'prefer-template': 'warn',
        'template-curly-spacing': 'warn',
        // Flag `async () => { await expr }` and auto-fix to `async () => await expr`. Prettier
        // always expands block bodies to multiline. The concise form stays on one line.
        'maninak/prefer-concise-async-arrow': 'warn',
        'maninak/no-nullish-comparison': 'warn',
        'arrow-parens': ['warn', 'always', { requireForBlockBody: true }],
        // `//# sourceMappingURL` and `//#region` break if spaced, as would `/*#__PURE__*/`
        'spaced-comment': [
          'warn',
          'always',
          {
            line: { markers: ['/', '#', '#region', '#endregion'], exceptions: ['/', '#'] },
            block: {
              markers: ['!'],
              exceptions: ['*', '#__PURE__', '#__NO_SIDE_EFFECTS__'],
              balanced: true,
            },
          },
        ],
        'consistent-return': 'warn',
        'complexity': ['warn', 40],
        'require-await': 'warn',
        'max-statements-per-line': 'warn',
        'no-empty': ['warn', { allowEmptyCatch: true }],
        'no-multiple-empty-lines': ['warn', { max: 1, maxBOF: 0, maxEOF: 1 }],
        'no-useless-return': 'warn',
        'no-undef-init': 'warn',
        // A `let` that is read but never assigned is always undefined, so every read is a bug.
        // Needs eslint >= 9.27.
        'no-unassigned-vars': 'error',
        // Re-throwing without `cause` drops the original error and the stack behind it, which
        // is exactly the context needed to diagnose the failure. Needs eslint >= 9.35.
        // `requireCatchParameter` stays off so a deliberate `catch {}` is still allowed.
        'preserve-caught-error': ['error', { requireCatchParameter: false }],

        /*
         * Rules from `eslint-plugin-unicorn` follow
         * ====================================================================================
         */
        // antfu inherits unicorn's default `checkNaN: false`. This sets it, so a bare `NaN`
        // reports too.
        'unicorn/prefer-number-properties': ['warn', { checkInfinity: false, checkNaN: true }],
        // `--fix` corrects a protocol compared without its colon, so it warns
        'unicorn/no-invalid-url-protocol-comparison': 'warn',
        // Calls and values a browser or runtime ignores or rejects, with no fix, so each is an
        // error
        'unicorn/no-async-iterator-callback': 'error',
        'unicorn/no-conflicting-constraints': 'error',
        'unicorn/no-incomplete-accessor-override': 'error',
        'unicorn/no-ineffective-csp-directives': 'error',
        'unicorn/no-invalid-boolean-attribute-value': 'error',
        'unicorn/no-invalid-dom-token': 'error',
        'unicorn/no-invalid-integrity': 'error',
        'unicorn/no-invalid-intl-options': 'error',
        'unicorn/no-invalid-property-descriptor': 'error',
        'unicorn/no-invalid-response-options': 'error',
        'unicorn/no-invalid-style-set-property': 'error',
        'unicorn/no-invalid-temporal-arithmetic': 'error',
        'unicorn/no-prevent-default-in-passive-listener': 'error',
        'unicorn/no-unused-iterator-helper': 'error',
        'unicorn/no-url-in-search-params': 'error',
        'unicorn/no-using-resource-escape': 'error',

        /*
         * Rules from `perfectionist` follow
         * ====================================================================================
         */
        'perfectionist/sort-imports': [SORT_IMPORTS_SEVERITY, buildSortImportsOptions()],
        'perfectionist/sort-named-imports': ['warn', { order: 'asc', type: 'natural' }],
        'perfectionist/sort-named-exports': ['warn', { order: 'asc', type: 'natural' }],
        'perfectionist/sort-exports': ['warn', { order: 'asc', type: 'natural' }],

        /*
         * Rules from `eslint-plugin-unused-imports` follow
         * ====================================================================================
         */
        'unused-imports/no-unused-imports': 'warn',
        'unused-imports/no-unused-vars': [
          'warn',
          {
            vars: 'all',
            varsIgnorePattern: '^_',
            args: 'after-used',
            argsIgnorePattern: '^_',
          },
        ],

        /*
         * Rules from `eslint-plugin-antfu` follow
         * ====================================================================================
         */
        // Collapse a description-only JSDoc block to a single line `/** text */` when it fits
        // the print width, normalizing the interior spacing `jsdoc/multiline-blocks` leaves
        'maninak/jsdoc-oneline': ['warn', { maxColumns: printWidth }],
        // Wrap any JSDoc line past the print width, since Prettier never wraps comments. It
        // only acts on a block with a line past the width, and `jsdoc-oneline` only produces
        // a line within it, so the two cannot loop.
        'maninak/jsdoc-max-len': ['warn', { maxColumns: printWidth }],
        // `/**` belongs to the two rules above, and this one owns the other forms in scripts
        // and `.vue`
        'maninak/comment-format': ['warn', { maxColumns: printWidth }],
        'maninak/file-header-max-lines': 'warn',
        // It conflicts with prettier, and `curly: 'all'` owns braceless ifs
        'antfu/if-newline': 'off',
        'antfu/import-dedupe': 'warn',
        'antfu/top-level-function': 'warn',
        'antfu/consistent-chaining': 'off', // conflict with prettier
        // `CallExpression` conflicts with prettier
        'antfu/consistent-list-newline': ['warn', { CallExpression: false }],
        // antfu/curly is declared at the top of this rules block (near its sibling curly rule)

        /*
         * Rules from `eslint-plugin-n` (exposed as `node/` in antfu) follow
         * ====================================================================================
         */
        // antfu default: off
        'node/prefer-global/process': ['warn', 'always'],

        /*
         * Rules from `@stylistic/eslint-plugin` (exposed as `style/` in antfu) follow.
         * Since maninak uses `stylistic: false`, antfu enables none of these by default.
         * ====================================================================================
         */
        // `ts/member-delimiter-style` was removed from @typescript-eslint v8 and moved here
        'style/member-delimiter-style': [
          'warn',
          {
            multiline: { delimiter: 'none', requireLast: true },
            singleline: { delimiter: 'semi', requireLast: false },
          },
        ],
      },
    },
    {
      /*
       * Rules for non-Vue files
       * ======================================================================================
       */
      files: ['**/*'],
      ignores: [GLOB_VUE, GLOB_SVELTE, GLOB_TOML, GLOB_CSS],
      plugins: { prettier },
      rules: {
        ...prettierRulesFixingConflictsWithEslint,
        ...prettierRecommendedRules,
        'prettier/prettier': ['warn', prettierOptions],
      },
    },
    {
      /*
       * Prettier parser override for known files that use JSONC semantics (trailing commas,
       * comments) despite the `.json` extension.
       * ======================================================================================
       */
      files: ['**/tsconfig*.json', '**/jsconfig*.json', '**/.vscode/*.json'],
      rules: { 'prettier/prettier': ['warn', { ...prettierOptions, parser: 'jsonc' }] },
    },
    {
      /*
       * Rules for shared utility function files
       * ======================================================================================
       */
      files: ['**/utils/**/*.ts', '**/util/**/*.ts'],
      rules: {
        'ts/explicit-function-return-type': [
          'warn',
          {
            allowExpressions: true,
            // eslint-disable-next-line id-length
            allowConciseArrowFunctionExpressionsStartingWithVoid: true,
            allowIIFEs: true,
          },
        ],
      },
    },
    {
      /*
       * Rules for test files
       * ======================================================================================
       * `eslint-plugin-jasmine` rules are used despite the name, because these ones are
       * framework-agnostic and work with any expect()-style API.
       */
      files: [...GLOB_TESTS],
      // eslint-disable-next-line ts/no-unsafe-assignment
      plugins: { jasmine: interopDefault(pluginJasmine) },
      rules: {
        'jasmine/new-line-before-expect': 'warn',
        'jasmine/new-line-between-declarations': 'warn',

        // overrides to antfu's defaults:
        // Test titles are natural-language sentences, so an uppercase first letter is right
        'test/prefer-lowercase-title': 'off',
        // fixable (renames test() to it()), so warn
        'test/consistent-test-it': ['warn', { fn: 'it' }],
      },
    },
    {
      /*
       * Rules for TypeScript type declaration files
       * ======================================================================================
       */
      files: ['**/*.d.ts'],
      rules: {
        'id-length': 'off',
        'ts/no-explicit-any': 'off',
        'unused-imports/no-unused-imports': 'off',
        'unused-imports/no-unused-vars': 'off',
      },
    },
    /*
     * Rules for Vue single-file components
     * ========================================================================================
     */
    ...(vueEnabled
      ? ([
          ...(pluginVueScopedCss!.configs.recommended as TypedFlatConfigItem[]),
          {
            name: 'maninak/vue-scoped-css/overrides',
            files: [GLOB_VUE],
            rules: {
              // An alias of `require-selector-used-inside`
              'vue-scoped-css/no-unused-selector': 'off',
              'vue-scoped-css/no-deprecated-v-enter-v-leave-class': 'error',
              'vue-scoped-css/require-selector-used-inside': 'warn',
            },
          },
        ] satisfies TypedFlatConfigItem[])
      : []),
    ...(vueEnabled
      ? ([
          {
            name: 'maninak/prettier-vue',
            files: [GLOB_VUE],
            // eslint-disable-next-line ts/no-unsafe-assignment
            plugins: { 'prettier-vue': pluginPrettierVue },
            rules: {
              ...prettierRulesFixingConflictsWithEslint,
              'prettier-vue/prettier': ['warn', prettierOptions],
            },
          },
          {
            name: 'maninak/vue/rules',
            files: [GLOB_VUE],
            settings: { [TEMPLATE_DIRECTIVES_SETTING]: true },
            rules: {
              // The first switches on what the second reports, see the first's own comment
              'maninak/no-unused-template-directive': 'warn',
              'vue/comment-directive': ['error', { reportUnusedDisableDirectives: true }],

              // overrides to antfu's defaults
              'vue/html-self-closing': [
                'warn',
                {
                  html: { void: 'always', normal: 'never', component: 'always' },
                  svg: 'always',
                  math: 'always',
                },
              ],
              'vue/no-v-html': 'error',
              'vue/require-prop-types': 'warn',
              'vue/require-default-prop': 'warn',
              // eslint-config-prettier switches these off, but antfu's vue() config can turn
              // several back on, so they are off here to leave Vue template formatting to
              // prettier-vue, since two fixers fighting over one template never converge
              'vue/html-indent': 'off',
              'vue/html-closing-bracket-newline': 'off',
              'vue/multiline-html-element-content-newline': 'off',
              'vue/singleline-html-element-content-newline': 'off',
              'vue/max-attributes-per-line': 'off',
              'vue/block-tag-newline': 'off',
              'vue/operator-linebreak': 'off',
              'vue/quote-props': 'off',

              'vue/multi-word-component-names': 'warn',
              'vue/prefer-import-from-vue': 'warn',
              'vue/no-dupe-keys': 'error',
              'vue/no-v-text-v-html-on-component': 'warn',
              'vue/no-setup-props-reactivity-loss': 'warn',
              'vue/block-order': ['warn', { order: ['script', 'template', 'style'] }],
              'vue/component-name-in-template-casing': ['warn', 'PascalCase'],
              'vue/component-options-name-casing': ['warn', 'PascalCase'],
              'vue/custom-event-name-casing': ['warn', 'camelCase'],
              'vue/define-macros-order': ['warn', { order: ['defineProps', 'defineEmits'] }],
              'vue/html-comment-content-spacing': ['warn', 'always', { exceptions: ['-'] }],
              'vue/no-restricted-v-bind': ['warn', '/^v-/'],
              'vue/no-useless-v-bind': 'warn',
              'vue/no-unused-refs': 'warn',
              'vue/prefer-separate-static-class': 'warn',

              /*
               * Version-agnostic Vue rules
               * These apply on any Vue major, under the Options API and Composition API alike.
               * --------------------------------------------------------------------------
               */
              'vue/no-unused-properties': [
                'warn',
                {
                  deepData: true,
                  groups: ['props', 'data', 'computed', 'methods', 'setup'],
                },
              ],
              // Nuxt auto-imports its built-ins (NuxtLink, NuxtPage, ...) and every component
              // under `components/`, none of which this rule can see, so under Nuxt it only
              // false-positives. The `@nuxt/eslint` module registers them and is the real fix.
              'vue/no-undef-components': isInConsumerDeps('nuxt') ? 'off' : 'warn',
              'vue/no-undef-properties': 'warn',
              'vue/max-template-depth': ['warn', { maxDepth: 8 }],
              'vue/no-required-prop-with-default': ['warn', { autofix: false }],
              'vue/html-button-has-type': [
                'warn',
                { button: true, submit: true, reset: true },
              ],

              /*
               * Vue 3+ rules
               * Type-based macros and the composition API, gated on the `vue` (or `nuxt`) dep
               * range. A Vue 2 codebase overrides them in its own `eslint.config.mjs`.
               * --------------------------------------------------------------------------
               */
              ...(isVueAtLeast(resolvedVueVersion, 3, 0)
                ? {
                    'vue/define-props-declaration': ['warn', 'type-based'],
                    'vue/define-emits-declaration': ['warn', 'type-based'],
                    'vue/no-unused-emit-declarations': 'warn',
                    'vue/component-api-style': ['warn', ['script-setup']],
                    'vue/prefer-define-options': 'warn',
                    'vue/require-typed-ref': 'warn',
                  }
                : {}),

              /*
               * Vue 3.5+ rules
               * Rules that require APIs introduced in Vue 3.5 (e.g. `useTemplateRef`).
               * --------------------------------------------------------------------------
               */
              ...(isVueAtLeast(resolvedVueVersion, 3, 5)
                ? { 'vue/prefer-use-template-ref': 'warn' }
                : {}),

              // Vue equivalents of native JS logic rules
              'vue/dot-notation': ['warn', { allowKeywords: true }],
              'vue/eqeqeq': ['warn', 'smart'],
              'vue/no-empty-pattern': 'warn',
              'vue/no-irregular-whitespace': 'warn',
              'vue/object-shorthand': [
                'warn',
                'always',
                { ignoreConstructors: false, avoidQuotes: true },
              ],
              'vue/prefer-template': 'warn',
            },
          },
        ] satisfies TypedFlatConfigItem[])
      : []),
  ] satisfies [Parameters<typeof antfu>['0'], ...TypedFlatConfigItem[]]
}
