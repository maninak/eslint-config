# Changelog

Notable changes per release, newest first. Anything that forces you to act before upgrading is called out under **Breaking**.

## 0.9.0 (2026-12-27)

### Breaking

- **`@ts-ignore`, `@ts-expect-error` and `@ts-nocheck` now need a reason of 10 characters or more, in TypeScript files and `<script lang="ts">`.** Write it on the same line, as in `// @ts-expect-error the library types this wrong`. To allow all three without a reason, call `maninak({ typescript: { overrides: { 'ts/ban-ts-comment': 'off' } } })`.
- **A disable comment in a Vue `<template>` that disables nothing, or that names a rule that does not exist, is now an error ([details](./README.md#disable-comments-in-vue-templates)).** ESLint on its own checks only the ones in scripts, so these used to pass unseen. Delete the ones it reports, since there is no autofix.
- **A `.vue` file with both a `<script>` and a `<script setup>` may now report problems that were hidden.** In such a file, problems inside the functions of the setup block went unreported, such as an unused variable or one used before its definition.

### Added

- The lint now warns when your lockfile holds two versions of Prettier, one for `.vue` files and one for the rest, because they can format the same code differently.

### Fixed

- `maninak({ unicorn: false })` no longer crashes the lint. The same goes for `node`, `perfectionist` and `test`.
- In a `.vue` file with `<script setup>` above a plain `<script>`, using what the plain one declares is no longer reported by `ts/no-use-before-define`. Vue runs the plain one first, wherever it sits.
- `--fix` no longer pulls a comment line that starts with a word and a colon, such as `known-limit:`, up into the paragraph above it.

## 0.8.2 (2026-12-27)

### Fixed

- **`--fix` no longer makes four rewrites that can change what your code does.** Upgrading does not undo what an earlier `--fix` wrote, so check your git history for them.
  - `setTimeout(() => save(draft), 100)` became `setTimeout(save, 100, draft)`. The first reads `draft` when the timer fires, the second when you schedule it, so a change in between is missed. The same goes for `setInterval`. `e18e/prefer-timer-args` is now off.
  - `list.filter(fn).length > 0` became `list.some(fn)`, which stops at the first match. If `fn` also deletes or saves something, the rest of the list is skipped. `!list.find(fn)` became `!list.some(fn)`, which gives the opposite answer when the item found is `0`, `''` or `false`. `e18e/prefer-array-some` still reports both, with no fix.
  - `/^https:/.test(link)` became `link.startsWith('https:')`, and the same with `endsWith`. When `link` is `undefined`, the regex answers `false` and `startsWith` throws. `unicorn/prefer-string-starts-ends-with` still reports it, with no fix.
  - `if (text.match(re))` became `if (re.test(text))`. If `re` has the `g` flag and is used more than once, `test` starts where the last match ended and can miss the next one. `e18e/prefer-regex-test` still reports it, with no fix.
- `maninak/no-nullish-comparison` no longer reports or rewrites a check that validates data ([details](./README.md#null-and-undefined-checks)). `--fix` used to turn `row.tags === undefined || Array.isArray(row.tags)` into `!row.tags || Array.isArray(row.tags)`, which also accepts `null`, `0`, `''` and `false`. Check your git history for this one too. Two things count as validating:
  - The value was cast from `any` or `unknown`, such as `const row = JSON.parse(text) as Row`, or is a property of such a value. A copy of it, or an item of it in a loop, is not recognised.
  - The same condition also tests its type, with `typeof`, `instanceof`, `=== true` or a type guard such as `Array.isArray`.
- `--fix` could leave a stray `)`, and so a file that does not parse, when `maninak/no-nullish-comparison` wrapped the long condition of a `return (...)` in `Boolean(...)`. That no longer happens when the condition is the whole returned value. It still can elsewhere, such as in `return x ?? (...)`, after `throw` or in a `let` with a type.
- A disable comment for a check that is no longer reported now warns as unused. `--fix` removes it.

## 0.8.1 (2026-12-26)

### Fixed

- `--fix` no longer switches off an inline config comment that spans several lines or runs past the print width, such as `/* eslint "no-console": "off" */` with its rule name in quotes. The same happened to some `exported` comments with a quoted name, and to some space-separated `global` lists ending in a comma. Upgrading does not restore a comment 0.8.0 already rewrote. Look for block comments whose first line of text is ` * eslint`, ` * global` or ` * exported` followed by rules or names, and remove the star before each line, keeping the closing `*/`.
- A comment with a very long run of backticks or unclosed `{` no longer stalls the lint. A single line of 10,000 backticks used to take over 10 seconds.

### Security

- The preset now uses minimatch 11, which fixes advisories [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) and [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4).

## 0.8.0 (2026-12-22)

### Breaking

- **Checks against `null` and `undefined` now warn, so a lint with `--max-warnings 0` fails until they are handled.** `--fix` rewrites those where the behaviour stays the same, such as `x === undefined` on an object to `!x`, and `!!x` to `x` or `Boolean(x)` ([details](./README.md#null-and-undefined-checks)). A check on a string gets editor suggestions and no fix, because `''` behaves differently. Numbers, booleans and unconstrained generics are left alone. A check whose fix TypeScript or `ts/no-misused-promises` would reject, such as `!!x` on a function that is always defined, is left alone when the lint has type information. Without it, such a cast in a `.ts` file, or a `.vue` file whose script has `lang="ts"`, is reported with no fix. Comparisons are checked only with type information and `strictNullChecks` on. Elsewhere only `!!x` is checked. That holds in `.js` files, in `.vue` files with `vueTypeAware` off, and when type-aware linting or `strictNullChecks` is off, where the lint also prints a warning. A repo with a backlog of string checks can stop those reports by passing `{ rules: { 'maninak/no-nullish-comparison': ['warn', { strings: 'off' }] } }` as the second argument to `maninak()`.
- **Comment lines past `printWidth` (95 unless you set it), and multi-line block comments not written as `/*`, ` * text`, ` */`, now warn, so a lint with `--max-warnings 0` fails until they are handled.** `--fix` rewrites most of them ([details](./README.md#comment-formatting)). A line that cannot wrap, such as a long directive or a comment after code, gets a warning to shorten it by hand. A JSDoc line holding `{@link ...}`, or a `|` inside a backtick code span or a `{...}` span, is now wrapped or reported too. It used to be skipped with no warning. A link that fits on a line stays whole.
- **A file header comment longer than 3 lines of text now warns, so a lint with `--max-warnings 0` fails until it is shortened or the rule is configured ([details](./README.md#comment-formatting)).** `maninak/file-header-max-lines` has no autofix.
- **New checks report, as errors, mistakes that `--fix` cannot correct.** They catch code a browser or runtime ignores or rejects, such as `classList.add('a b')`, which throws because a class name cannot hold a space. They also report a plain number assigned to an enum, and a type that collapses to `{}`, such as `Omit` on a nullable type. Many offer an editor suggestion. The rules are `ts/no-generated-empty-object-type`, `ts/no-unsafe-enum-assignment`, and these from `unicorn`: `no-async-iterator-callback`, `no-conflicting-constraints`, `no-incomplete-accessor-override`, `no-ineffective-csp-directives`, `no-invalid-boolean-attribute-value`, `no-invalid-dom-token`, `no-invalid-integrity`, `no-invalid-intl-options`, `no-invalid-property-descriptor`, `no-invalid-response-options`, `no-invalid-style-set-property`, `no-invalid-temporal-arithmetic`, `no-prevent-default-in-passive-listener`, `no-unused-iterator-helper`, `no-url-in-search-params` and `no-using-resource-escape`. To lower one, pass `{ rules: { 'unicorn/no-invalid-dom-token': 'warn' } }`, or `'off'`, as the second argument to `maninak()`. For the two `ts/` rules, pass `typescript: { overridesTypeAware: { 'ts/no-unsafe-enum-assignment': 'warn' } }` in the first argument instead, because they need type information.
- **In a Nuxt project, `vue/no-v-html` and `vue/prop-name-casing` now report as errors, and so does `valid-typeof` in `.ts` and `.vue` files, as they already did outside Nuxt.** Nuxt's config used to lower them to warnings or switch them off. `no-unused-expressions` now warns there too.
- **`url.protocol === 'https'` now warns, via `unicorn/no-invalid-url-protocol-comparison`, and `--fix` writes `url.protocol === 'https:'`.** The comparison was never true, because `URL#protocol` ends in a colon, so a branch that never ran now runs. Check those diffs.
- **`no-extra-boolean-cast` is replaced by `maninak/no-extra-boolean-cast`, which leaves a cast alone where TypeScript needs it, such as `if (!!fn)` on a function that is always defined.** `--fix` used to write `if (fn)`, which fails typecheck. A config entry or `eslint-disable` comment that names `no-extra-boolean-cast` must name `maninak/no-extra-boolean-cast` instead. Without type information, such a cast is reported with no fix ([details](./README.md#null-and-undefined-checks)).
- **`vue/no-ref-as-operand` now also finds refs through their types, so `.vue` files linted with type information can get warnings on code that used to pass.** A method the ref's own type declares, such as `.trigger()` on a VueUse `computedWithControl`, is not reported.

### Changed

- Rules whose `--fix` corrects most of their findings now warn, so a lint without `--max-warnings 0` no longer fails on them. They used to be errors. This covers about 120 rules from `@antfu/eslint-config`, such as `yoda`, `no-var`, `object-shorthand`, most `regexp/` and `jsonc/` rules and `vue/no-ref-as-operand`. It also covers a global `parseFloat`, `isNaN` or `isFinite`, a global `parseInt` with a radix other than 10, a bare `NaN`, and `::v-deep`, `::v-global` or `::v-slotted` in scoped CSS. `eqeqeq`, `test/no-only-tests`, `test/no-identical-title`, `vue/valid-next-tick`, `regexp/no-super-linear-backtracking`, `regexp/no-missing-g-flag`, `regexp/no-misleading-unicode-character` and `regexp/no-unused-capturing-group` stay errors, because `--fix` leaves most of their findings. A rule you set in your own block keeps the severity you gave it, and one set to `error` through an integration's `overrides` option, such as `typescript: { overrides }`, stays an error, also in a Nuxt project.

### Added

- A project on TypeScript 7 now sees a `MANINAK_TS6_BRIDGE` warning saying its type-aware rules run on TypeScript 6. Nothing used to tell you. To hide the warning, set `NODE_OPTIONS=--disable-warning=MANINAK_TS6_BRIDGE`.

### Fixed

- A `//# sourceMappingURL=...` comment is no longer rewritten to `// # sourceMappingURL=...`. `--fix` used to break the source map link.
- In a Nuxt project, the preset's own rule choices now apply, whether they are looser or stricter than Nuxt's. Nuxt's config used to switch dozens of them back, so such a project got errors the preset turns off or lowers, such as `ts/no-explicit-any` and `ts/consistent-type-imports`. The stricter ones are under **Breaking**.
- After a preset upgrade, `--cache` now lints every file again. It used to keep its earlier results for files you had not changed, so a rule fixed in the new version could keep reporting, or stay silent, until you edited the file.

## 0.7.0 (2026-10-16)

### Breaking

- **Passing `vue: true`, or a `vue` options object, in a project that lists neither `vue` nor `nuxt` now turns on the preset's Vue rules.** That includes Prettier formatting and the scoped-CSS rules in `.vue` files. Expect new findings in every `.vue` file. Most of them fix themselves with `--fix`.
- **Passing an option as `undefined`, as a conditional option often does, now behaves like leaving it out.** `typescript: undefined` used to drop every TypeScript rule change the preset makes. `react: undefined` switched the React rules off. `svelte: undefined` failed every `.svelte` file with a parsing error. `vue: undefined` left `.vue` files out of type-aware linting. Expect new findings wherever you passed one of these as `undefined`.

### Added

- A project on TypeScript 7 now gets type-aware linting, checked by the TypeScript 6 the preset ships ([details](./README.md#7-recommended-tsconfigjson-options)). Installing used to fail with `ERESOLVE` on npm, and every lint failed with `typescript-eslint does not support TS 7.0.` on pnpm and Yarn. The install may warn that typescript-eslint's `typescript` peer is unmet, which is expected.

### Fixed

- Passing `vue: false` in a Vue or Nuxt project now switches the Vue rules off. In a Vue project it used to fail every lint with `Could not find plugin "vue"`.
- A stylesheet using `@supports selector(...)` or `@supports (--custom: value)` no longer crashes the lint. It used to fail with a `TypeError` from `css/use-baseline`.
- A `.vue` or `.svelte` file in a project without that framework is no longer linted. It used to fail with `Parsing error: Adjacent JSX elements must be wrapped in an enclosing tag`. A `.svelte` file still hit this in 0.6.0 when `sortImports` or the Tailwind rules were on.
- A `package.json` or `pnpm-workspace.yaml` that fails to parse now prints a warning naming the file and what it costs. A broken sub-package `package.json` or `pnpm-workspace.yaml` used to be skipped without a word, so the framework, Tailwind or type-aware rules could be off with no reason given.
- Passing `vueTypeAware: true` while type-aware linting is off, through `typescript: false` or because no tsconfig is found, now prints a warning. It used to be ignored without a word.
- The Tailwind rules now check class names inside a type assertion such as `as const`, or a `satisfies` expression. `better-tailwindcss/no-concatenated-classes` no longer reports a `${classes ?? 'rounded'}` or `||` fallback inside a class string.

### Security

- Linting a markdown file with a very large table no longer takes tens of seconds. A 4,000-row table took about a second, and each doubling of its rows took four times as long. The preset now ships Prettier 3.9.10, which fixes advisory [GHSA-4cm8-f57v-mqm6](https://github.com/prettier/prettier/security/advisories/GHSA-4cm8-f57v-mqm6).

## 0.6.0 (2026-09-25)

### Breaking

- **ESLint 10.4 or newer is required.** Move your project to ESLint 10 before upgrading, following ESLint's [v10 migration guide](https://eslint.org/docs/latest/use/migrate-to-10.0.0). The preset used to accept `^9.38.0 || ^10.0.0`, although a plugin it bundles already needed 10.4.
- **Node `^22.22.2` or `>=24.15.0` is required.** Upgrade Node first if yours is older. The preset used to accept Node 20 and earlier 22 and 24 releases, which several of its bundled plugins do not support.
- **A Nuxt project that does not list `vue` in its dependencies now gets the preset's Vue rules.** That includes Prettier formatting and the scoped-CSS rules in `.vue` files, which such a project never had. Expect new findings in every `.vue` file. Most of them fix themselves with `--fix`.

### Added

- `@maninak/eslint-config/prettier` exports the preset's Prettier options. Re-export it from your `prettier.config.mjs`, and running Prettier formats files the way ESLint expects them.
- A `prettier` option overrides the preset's Prettier options when ESLint checks formatting. A `.prettierrc` never could, although the README said it did. The README's Prettier options section shows how to keep one set of options for both.

### Changed

- `vue/require-default-prop` now reports an optional `defineModel()` that is not boolean and has no default.
- A few rules report more than before. `ts/unified-signatures` reports identical overloads. `ts/no-misused-promises` reports unions holding several promise types. `css/use-baseline` checks CSS-wide keywords such as `revert-layer`. `css/use-baseline` and `css/font-family-fallbacks` also check names written in uppercase. `css/no-duplicate-keyframe-selectors` catches selectors that are equivalent but spelled differently.
- `--fix` now reorders `@param` tags to match the function signature.
- `.svelte`, `.svelte.ts` and `.svelte.js` files no longer warn about lines over 95 columns. No other file type did.

### Fixed

- Linting a `.vue` file that Prettier would reformat now reports the formatting diff on ESLint 10. It used to crash with `TypeError: context.getSourceCode is not a function`.
- `--fix` now adds braces to a one-line `if` such as `if (!entry) return ''`. It used to loop between two rules that wanted different line breaks and leave the line flagged. One of the two, `antfu/if-newline`, is now off.
- The CSS rules no longer run on the `<style>` block of a `.vue` file, which `eslint-plugin-vue-scoped-css` already lints. A comment there such as `/* eslint-disable vue-scoped-css/require-selector-used-inside */` used to fail with `Definition for rule ... was not found`.
- `require('@maninak/eslint-config')` now works, with the factory on `.default`. It used to throw `TypeError: Function.prototype.apply was called on [object Module]` on the first call.
- A `.svelte` file in a project without Svelte is no longer linted. It used to fail with `Parsing error: Adjacent JSX elements must be wrapped in an enclosing tag`.
- In a Nuxt project, a failure to load Nuxt's own ESLint config now prints a warning with the error. The Nuxt rules used to switch off without a word.
- Formatting markdown no longer deletes the spaces around inline code when the paragraph contains a `$` elsewhere. `` `$BAR` from `c.sh` `` used to become `` `$BAR`from`c.sh` ``.
- Tailwind stylesheets using `@apply` with an opacity modifier such as `bg-red-500/50`, or a `@utility` that mixes declarations with nested rules, now parse. They used to fail with a parse error.

## 0.5.0 (2026-08-14)

### Breaking

- **Node 18 is dropped.**
  - The supported range is now `^20.19.0 || ^22.13.0 || >=24`.
  - That floor is what the bundled plugins themselves declare, and a test derives it from their manifests so it cannot drift again.
- **ESLint must be `^9.38.0` or newer**, up from `^9.10.0`, as required by `no-unassigned-vars` and `preserve-caught-error`.
- **CSS files are linted now.**
  - `@eslint/css` is included. Until now `.css` was neither linted nor formatted by the preset.
  - Where Tailwind is detected, the parser is taught Tailwind's dialect, so a v4 entry point using `@theme`, `@custom-variant`, `@utility` and `@apply` parses instead of failing outright.
  - Expect new findings in any project with stylesheets. Pass `css: false` to switch them off.
- **Vue SFCs are linted type-aware by default.**
  - Rules needing type information used to stop at the `.vue` boundary without saying so, which let a Vue or Nuxt project believe they were enforced everywhere while the files holding most of its code were exempt.
  - Where no resolved tsconfig covers SFCs, the preset warns once and leaves type-aware linting off, instead of throwing as it did before.
  - Pass `vueTypeAware: false` to switch it off.
- **Tailwind rules moved to `eslint-plugin-better-tailwindcss`.**
  - Tailwind 3 and 4 both lint now.
  - The preset finds your theme file itself: the CSS file importing Tailwind on v4, or `tailwind.config.js` on v3.
  - A Tailwind reachable only transitively, through `@nuxt/ui` for instance, resolves too, so `tailwindcss` is an optional peer rather than a required devDependency.
  - Where several files could be the theme, the preset names them and stays off. Set `tailwind: { entryPoint }` to settle it.
- **Markdown prose is soft-wrapped**, via prettier's `proseWrap: 'never'`. Existing hard-wrapped markdown reflows the first time it is formatted.

### Added

- `sortImports`, to splice your own import groups in without restating the preset's.
- `filenameCase`, off by default, with carve-outs for Vue and Nuxt file conventions.
- `requireJsdoc` accepts an options object. `requireJsdocInUtils` is deprecated in its favour.
- `no-unassigned-vars` and `preserve-caught-error` across the preset.
- `@antfu/eslint-config` 9.3, restoring Vue and Nuxt coverage that had been silently lost.

### Fixed

- **`curly` was switched off everywhere.**
  - `eslint-config-prettier` disables it, and the preset applied that set in a later block than the one configuring `curly: ['warn', 'all']`, so brace enforcement was dead for every file type.
  - Expect brace warnings that never appeared before.
- **Vue 3.10 and newer read as older than 3.5**, because version detection ran through `Number.parseFloat('3.10')`, which is `3.1`. Those projects were served the pre-3.5 rule set.
- **`vueTypeAware` only judged the first tsconfig**, so a project splitting SFC coverage across two was wrongly told its SFCs were uncovered.
- **`maninak/compact-return`'s autofixer could detach a standalone comment** from the return it belonged to.
- **JavaScript comment and style rules fired on TOML, YAML, JSON and markdown.**
- **`maninak/jsdoc-max-len` double-indented expanded blocks** instead of reflowing the paragraph.

### Internal

Vue and Tailwind plugins load only when their config blocks are built. Each feature moved into its own module under `src/features/`.

## 0.4.0 (2026-07-14)

- Added `maninak/jsdoc-max-len`, which wraps over-long JSDoc lines.
- Lint scripts gained `--concurrency=auto` and the content cache strategy.

## 0.3.1 (2026-07-13)

- Nuxt convention-file exemptions now apply inside workspace sub-packages too.

## 0.3.0 (2026-07-13)

- Added the `maninak/prefer-concise-async-arrow`, `maninak/compact-return` and `maninak/jsdoc-oneline` rules.
- Custom-rule autofixers are precise: return types, parameters and comments survive a fix.
- Frameworks are detected across workspace sub-packages, and `vue/no-undef-components` is gated on Nuxt.

## 0.2.5 (2026-06-13)

- `eslint-config-prettier`'s disables are applied properly, and TOML handling fixed.
- `ignoreArrowShorthand` expanded to allow single-line callbacks.

## 0.2.4 (2026-06-12)

- Refined when a blank line before a function is allowed, and allowed long class declarations.

## 0.2.3 (2026-06-11)

- Vue formatting fixes, `ts/strict-boolean-expressions` off, `pnpm-workspace.yaml` no longer linted, and gentler prettier whitespace handling.

## 0.2.2 (2026-06-10)

- Stopped crashing the VS Code ESLint extension on Vue files, and improved Svelte edge cases.

## 0.2.1 (2026-06-10)

- `tsconfigPath` accepts an array, and tsconfigs are parsed as JSONC.
- Dogfooding works without building first.

## 0.2.0 and earlier

See the git history.
