# @maninak/eslint-config

> _No-sweat, lint and format everything_! 🪄

[![Support maninak](https://img.shields.io/badge/Support-Donate-F6C915)](https://maninak.com/donate)

[![NPM downloads per week](https://img.shields.io/npm/dw/@maninak/eslint-config.svg)](https://npm-stat.com/charts.html?package=%40maninak%2Feslint-config) [![Repos depending on @maninak/eslint-config](https://badgen.net/github/dependents-repo/maninak/eslint-config?color=blue)](https://github.com/maninak/eslint-config/network/dependents) [![Github stars](https://badgen.net/github/stars/maninak/eslint-config)](https://github.com/maninak/eslint-config/stargazers) [![rad: - z22BzXnj6B9PmE6P5Gg67XCDURPzB](https://img.shields.io/static/v1?label=rad%3A&message=z22BzXnj6B9PmE6P5Gg67XCDURPzB&color=6666FF&logo=radicle&logoColor=FFFFFF&cacheSeconds=64800)](https://app.radicle.at/nodes/seed.radicle.at/rad:z22BzXnj6B9PmE6P5Gg67XCDURPzB)

## Features

An opinionated lint-and-format suite that has your back, cleans up after you, and stays out of your way.

- Lints your code with **ESLint** and formats it with **Prettier**
- Formats with spaces, single quotes, no semicolons and trailing commas, each overridable
- Has rules for TypeScript, Vue, Tailwind CSS, Node.js and test files
- Fixes most findings on save and on `git commit`, once you add steps 4 and 8 below
- Adds missing imports on save, removes unused ones, and keeps the rest sorted and grouped
- Skips whatever your `.gitignore` skips
- Works in both ESM and CJS projects
- Based on [`@antfu/eslint-config`](https://github.com/antfu/eslint-config/)

## Supports

| Technology                                                       | Status |
| ---------------------------------------------------------------- | ------ |
| JavaScript / TypeScript                                          | ✅     |
| Vue (rules matched to the installed major) / Nuxt / scoped CSS   | ✅     |
| React / Next.js                                                  | ✅     |
| Svelte (linting only, no Prettier formatting)                    | ✅     |
| JSX / TSX                                                        | ✅     |
| Node.js                                                          | ✅     |
| JSON / JSONC / JSON5                                             | ✅     |
| YAML / TOML                                                      | ✅     |
| Markdown                                                         | ✅     |
| Test files (Vitest, Jest, Playwright, WDIO, Mocha, Jasmine, ...) | ✅     |
| Tailwind CSS (v3 and v4, auto-detected)                          | ✅     |
| CSS                                                              | ✅     |

## Setup

Steps 1 to 3 get you linting. Steps 4 to 8 are optional.

### 1. Install

```bash
npm install -D @maninak/eslint-config eslint@^10.4.0
```

### 2. Create config file

```js
// eslint.config.mjs
import maninak from '@maninak/eslint-config'

export default maninak()
```

> _The `.mjs` extension makes this work in CommonJS and ESM projects alike._

### 3. Add npm script

Add the following to your `package.json` for local and CI invocation:

```json
{
  "scripts": {
    "lint": "eslint . --max-warnings 0 --no-warn-ignored --cache --cache-strategy content --cache-location node_modules/.cache/eslint --concurrency=auto"
  }
}
```

> _To lint and auto-fix all files: `npm run lint -- --fix`._

> _Drop `--concurrency=auto` on a small repo without type-aware rules, where it makes linting slower._

### 4. VS Code Support

Install the [VS Code ESLint extension](https://marketplace.visualstudio.com/items?itemName=dbaeumer.vscode-eslint) and the [EditorConfig extension](https://marketplace.visualstudio.com/items?itemName=EditorConfig.EditorConfig).

To share these with your team, create `.vscode/extensions.json` with the following:

```json
{
  "recommendations": ["dbaeumer.vscode-eslint", "EditorConfig.EditorConfig"]
}
```

Then create `.vscode/settings.json` with the following and commit both files to your repo:

```jsonc
{
  // ESLint already formats, and the Prettier extension would fight it over the same edits
  "prettier.enable": false,
  "editor.formatOnSave": false,

  "editor.tabSize": 2,
  "editor.detectIndentation": false,

  // Auto-fix lint errors and auto-add missing imports on save
  "editor.codeActionsOnSave": {
    "source.fixAll.eslint": "explicit",
    "source.addMissingImports": "explicit",
  },

  "eslint.validate": [
    "javascript",
    "javascriptreact",
    "typescript",
    "typescriptreact",
    "vue",
    "markdown",
    "json",
    "jsonc",
    "yaml",
    "toml",
  ],

  // Optional personal preferences below

  // Flag a commit subject over the conventional 72 chars, and lint the message box
  "git.inputValidationSubjectLength": 72,
  "git.inputValidation": true,
}
```

### 5. Line-break consistency between Linux/Mac and Windows

Create a `.gitattributes` file in your project root and commit it:

```gitattributes
* text=auto eol=lf
```

### 6. Cross-editor Support

Create an `.editorconfig` file in your project root and commit it. VS Code reads it through the EditorConfig extension from step 4, other editors natively or through a plugin.

```ini
root = true

[*]
indent_style = space
indent_size = 2
end_of_line = lf
charset = utf-8
trim_trailing_whitespace = true
insert_final_newline = true

[*.md]
trim_trailing_whitespace = false
```

### 7. Recommended `tsconfig.json` options

Each group works without the others. On an existing codebase, turn on group B one option at a time, because each can surface latent bugs.

```jsonc
{
  "compilerOptions": {
    // -- A. The baseline this preset assumes --
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true,
    "forceConsistentCasingInFileNames": true,
    "isolatedModules": true,
    "moduleDetection": "force",

    // -- B. Suggested stricter checks --
    "noImplicitOverride": true,
    "noUncheckedIndexedAccess": true,
    "noPropertyAccessFromIndexSignature": true,
    "exactOptionalPropertyTypes": true,
    "useUnknownInCatchVariables": true,
    "allowUnusedLabels": false,
    "allowUnreachableCode": false,

    // -- C. Suggested performance options --
    "skipLibCheck": true,
    "incremental": true,
    "tsBuildInfoFile": "node_modules/.cache/typescript/.tsbuildinfo",
  },
}
```

With TypeScript 7 in the root `node_modules`, the type-aware rules run on the TypeScript 6 the preset ships. If every file fails with `Could not read Project Service default project`, move `checkers`, `singleThreaded` and `deduplicatePackages` from your tsconfig to the `tsc` command line, because TypeScript 6 rejects them. Under Yarn Plug'n'Play, set `nodeLinker: node-modules`.

### 8. Pre-commit hooks

Install the hook runner and the staged-file linter:

```bash
npm install -D simple-git-hooks lint-staged
```

Add the following to your `package.json`:

```json
{
  "scripts": {
    "postinstall": "npx simple-git-hooks"
  },
  "simple-git-hooks": {
    "pre-commit": "npx lint-staged"
  },
  "lint-staged": {
    "*": "eslint --fix --max-warnings 0 --no-warn-ignored --cache --cache-strategy content --cache-location node_modules/.cache/eslint"
  }
}
```

Then activate the hooks once. Every later `npm install` does it for you.

```bash
npx simple-git-hooks
```

## Customization

Pass an options object first, then any number of flat config objects:

```js
// eslint.config.mjs
import maninak from '@maninak/eslint-config'

export default maninak(
  {
    // Files and directories to exclude from linting (added to the built-in ignores)
    ignores: ['generated/**', 'src/deprecated'],
  },

  // Flat config objects, merged after the preset
  {
    files: ['src/myModule.ts'],
    rules: { 'ts/no-explicit-any': 'off' },
  },
)
```

Every [antfu/eslint-config option](https://github.com/antfu/eslint-config#customization) is forwarded unchanged. This preset adds:

| Option | Default | What it does |
| --- | --- | --- |
| [`css`](#css) | on when the project has any `.css` | Lints `.css`, Tailwind dialect included |
| [`tailwind`](#tailwind-css) | on when exactly one theme file is found | Tailwind class rules |
| [`vueTypeAware`](#type-aware-linting-inside-vue-files) | `true` | Extends type-aware rules into `.vue` |
| [`requireJsdoc`](#require-jsdoc-on-shared-utility-code) | `false` | JSDoc on exported utility code |
| [`filenameCase`](#enforce-filename-casing) | `false` | One casing convention for filenames |
| [`sortImports`](#add-your-own-import-groups) | the preset's own groups | Adds import groups of your own |
| [`prettier`](#prettier-options) | the preset's own options | Overrides Prettier options |

### Multiple tsconfig files

Type-aware linting is on when your project root has a `tsconfig.json` and a package in the workspace declares `typescript`. ESLint also finds nested files named `tsconfig.json`. If one of your tsconfigs has another name, list them all:

```js
export default maninak({
  typescript: {
    tsconfigPath: ['./tsconfig.json', './test/e2e/tsconfig.wdio.json'],
  },
})
```

### Vue accessibility rules

Off by default:

```js
export default maninak({
  vue: { accessibility: true },
})
```

> _This covers `.vue` files only. For JSX/TSX, add `eslint-plugin-jsx-a11y` separately._

### Disable comments in Vue templates

A disable comment in a `<template>`, such as `<!-- eslint-disable-next-line vue/no-v-html -->`, is reported as an error when it disables nothing or names a rule that does not exist. ESLint on its own checks only the ones in scripts. There is no autofix.

The rule `maninak/no-unused-template-directive` switches the check on. Set it to `'warn'` or `'off'`, never `'error'`. A run with `--quiet` skips the rules that warn, so a comment for one of them looks unused. At `'warn'`, this rule is skipped too, and nothing is reported by mistake.

To turn it off:

```js
export default maninak(
  {},
  { files: ['**/*.vue'], rules: { 'maninak/no-unused-template-directive': 'off' } },
)
```

### Require JSDoc on shared utility code

`requireJsdoc: true` requires a JSDoc description on `export`ed functions, classes and methods in `utils/`, `util/`, `lib/` and `helpers/` folders, and in files with those names (`utils.ts`). Test files are always exempt. To enforce it elsewhere, or more strictly, pass an object:

```ts
export default maninak({
  requireJsdoc: {
    files: ['src/domain/**/*.ts', 'packages/*/src/**/*.ts'],
    severity: 'error',
  },
})
```

| Key | Default | What it does |
| --- | --- | --- |
| `files` | the utility globs above | Globs to enforce on, **replacing** the defaults |
| `extraFiles` | `[]` | Globs enforced **in addition** to `files` |
| `publicOnly` | `true` | Only `export`ed declarations need a block |
| `require` | `FunctionDeclaration`, `MethodDefinition` and `ClassDeclaration` on, `ArrowFunctionExpression` and `FunctionExpression` off | An object setting each kind to `true` or `false`, merged over that default |
| `description` | `true` | Also enforce `jsdoc/require-description` |
| `severity` | `'warn'` | Severity for both JSDoc rules |

> _`requireJsdocInUtils: true` is the old spelling of `requireJsdoc: true`. It still works, and is ignored when `requireJsdoc` is also set._

### Enforce filename casing

`filenameCase: true` requires camelCase for `.ts`, `.mts`, `.cts`, `.js`, `.mjs` and `.cjs` files, and PascalCase for `.vue` components. Pass an object to change that. There is no autofix.

| Key        | Default        | What it does                                         |
| ---------- | -------------- | ---------------------------------------------------- |
| `ts`       | `'camelCase'`  | Casing for the JS/TS family, or `false` to skip them |
| `vue`      | `'pascalCase'` | Casing for `.vue`, or `false` to skip them           |
| `ignore`   | `[]`           | Extra globs exempt from the check                    |
| `severity` | `'error'`      | Severity for the `ts` and `vue` checks               |

The casings are `camelCase`, `kebabCase`, `pascalCase` and `snakeCase`.

`.tsx` and `.jsx` files are never checked. With Vue support on, neither are paths whose names Vue or Nuxt relies on, such as `pages/`, `layouts/`, `server/`, `error.vue` and `[id].vue`. In a name such as `pack-io.worker.ts`, only `pack-io` is checked.

### Type-aware linting inside `.vue` files

On by default in a Vue or Nuxt project with [type-aware linting](#multiple-tsconfig-files). Your tsconfig's `include` must cover `.vue` files, as the `.nuxt/tsconfig.json` that Nuxt generates does. If it doesn't, the preset warns and skips the type-aware rules in `.vue` files, or fails the lint if you set `vueTypeAware: true` yourself.

The type-aware rules check only the `<script>` block, and make linting a Vue-heavy project take about 1.5x as long. To turn them off in `.vue` files:

```ts
export default maninak({
  vueTypeAware: false,
})
```

### `null` and `undefined` checks

`maninak/no-nullish-comparison` reports comparisons such as `x === undefined`, `x !== null` and `x == null`. What it does depends on the type of `x`:

| Type of `x`, besides `null` and `undefined` | Result |
| --- | --- |
| Never falsy, such as an object or an array | Asks for `!x` or `Boolean(x)`, and `--fix` writes it where that is safe |
| String | Reported without a fix, with editor suggestions, because `''` may be a value |
| Anything else, such as a number or a boolean | Not reported |

A check that validates data is not reported either: `x` was cast from `any` or `unknown`, or the same condition also tests its type, as in `x === undefined || Array.isArray(x)`.

It also reports `!!x`, together with `maninak/no-extra-boolean-cast`, which replaces ESLint's `no-extra-boolean-cast`.

Both [type-aware linting](#multiple-tsconfig-files) and `strictNullChecks` (part of `strict`) must be on, or only `!!x` is checked. To leave strings alone:

```ts
export default maninak(
  {},
  {
    rules: { 'maninak/no-nullish-comparison': ['warn', { strings: 'off' }] },
  },
)
```

### Comment formatting

| Rule | What it does |
| --- | --- |
| `maninak/comment-format` | Wraps `//`, `/* */` and, in `.vue` templates, `<!-- -->` comments at `printWidth` (95 by default), and gives multi-line `/* */` blocks a `*` before each line |
| `maninak/css-comment-format` | The same in `.css` files, when the [`css`](#css) option is on |
| `maninak/jsdoc-max-len` | Wraps `/**` blocks at `printWidth` |
| `maninak/file-header-max-lines` | Warns on a header comment past 3 lines of text, with no autofix. Licence text goes in `/*!`, which is exempt |

`--fix` rewraps from the long line down to the end of its paragraph. It never joins a line that starts with a word and a colon, such as `note:` or `known-limit:`, to the paragraph above. To keep any other two lines apart, put a blank comment line between them.

To change or turn off these rules:

```js
export default maninak(
  {},
  {
    rules: {
      'maninak/comment-format': 'off',
      'maninak/file-header-max-lines': ['warn', { max: 5 }],
    },
  },
  // Leave this out when the `css` option is off, or ESLint parses `.css` as JavaScript
  { files: ['**/*.css'], rules: { 'maninak/css-comment-format': 'off' } },
)
```

### CSS

[`@eslint/css`](https://github.com/eslint/css) lints `.css` files, which Prettier formatting does not cover. `eslint-plugin-vue-scoped-css` lints the `<style>` blocks of `.vue` files.

```js
export default maninak({
  css: { available: 'newly' }, // an app targeting current browsers
  // css: false,               // or switch the .css rules off
})
```

`available` sets how new a feature may be before `css/use-baseline` objects. The default, `'widely'`, allows what the major browser engines have all had for 30 months. `'newly'` also allows things like `anchor-name`.

### Tailwind CSS

Rules from [`eslint-plugin-better-tailwindcss`](https://github.com/schoero/eslint-plugin-better-tailwindcss) are on when Tailwind is in your workspace and exactly one file defines your theme. If the preset warns that it found none or several, name the file:

```js
export default maninak({
  // Tailwind v4: the CSS file that starts `@import "tailwindcss"`
  tailwind: { entryPoint: './apps/web/assets/css/main.css' },

  // Tailwind v3: your config file instead
  // tailwind: { tailwindConfig: './tailwind.config.js' },

  // or switch the rules off entirely
  // tailwind: false,
})
```

On v4, add `tailwindcss` to the devDependencies of the package that owns that CSS file if only another package, such as `@nuxt/ui`, brings it in.

### Add your own import groups

`sortImports` adds groups to the preset's `perfectionist/sort-imports` ordering:

```ts
export default maninak({
  sortImports: {
    customGroups: [
      {
        groupName: 'extension-internal',
        elementNamePattern: '^extension(?:Utils|Helpers)/',
        after: 'value-external',
      },
    ],
  },
})
```

| Key               | What it does                                               |
| ----------------- | ---------------------------------------------------------- |
| `customGroups`    | Groups to add to the preset's ordering                     |
| `internalPattern` | Replaces the preset's `internalPattern` (`['^@/', '^~/']`) |

Each custom group needs a `groupName`. Set `after` or `before` to the name of a preset group, or your group goes just before `unknown`. You can also set any key `perfectionist/sort-imports` accepts in its own `customGroups`.

The preset's groups, in order: `type-import`, `[type-parent, type-sibling, type-index, type-internal]`, `value-builtin`, `value-external`, `value-internal`, `[value-parent, value-sibling, value-index]`, `side-effect`, `ts-equals-import`, `unknown`.

### Markdown prose is soft-wrapped

`--fix` keeps each paragraph, list item and blockquote on one line. In an existing repo, the first run also joins badges stacked on separate lines. To keep your own line breaks, set `proseWrap: 'preserve'` as shown in [Prettier options](#prettier-options).

### Prettier options

If you also run Prettier outside ESLint, point it at the preset's options:

```js
// prettier.config.mjs
export { default } from '@maninak/eslint-config/prettier'
```

To change an option, override it there and pass the same object to `maninak()`, because the preset's options win over a Prettier config file when ESLint checks formatting:

```js
// prettier.config.mjs
import maninakPrettier from '@maninak/eslint-config/prettier'

export default { ...maninakPrettier, proseWrap: 'preserve' }
```

```js
// eslint.config.mjs
import maninak from '@maninak/eslint-config'
import prettierConfig from './prettier.config.mjs'

export default maninak({ prettier: prettierConfig })
```

ESLint reads `plugins` from the config file only, and cannot apply `overrides` to an option set at the top level or by the preset.

### Disable Prettier formatting enforcement

```js
export default maninak(
  {},
  {
    rules: {
      'prettier/prettier': 'off',
      'prettier-vue/prettier': 'off',
    },
  },
)
```

### Silencing a rule

```ts
const unused1 = unusedVar // eslint-disable-line unused-imports/no-unused-vars

// eslint-disable-next-line unused-imports/no-unused-vars
const unused2 = unusedVar

/* eslint-disable unused-imports/no-unused-vars */
const unused3 = unusedVar
const unused4 = unusedVar
/* eslint-enable unused-imports/no-unused-vars */
```

Omit the closing `eslint-enable` to silence the rest of the file, or turn the rule off in `eslint.config.mjs` to silence the whole repo.

## Support

If this library saves you time, or you would like to see it keep getting better, here are a few ways to appreciate prior and support further development:

- 🌱 Star this repo on [GitHub](https://github.com/maninak/eslint-config) and seed it on [Radicle](https://app.radicle.at/nodes/seed.radicle.at/rad:z22BzXnj6B9PmE6P5Gg67XCDURPzB)
- 🗣️ Share it with colleagues who spend their evenings arguing about semicolons
- 💛 Chip in with a [donation](https://maninak.com/donate).

[![Support maninak](https://img.shields.io/badge/Support-Donate-F6C915)](https://maninak.com/donate)

Every bit, a kind message included, makes maintaining this and my other open-source tools more sustainable. Thank you!

## License

[MIT](./LICENCE) License &copy; 2019-PRESENT [Kostis Maninakis](https://maninak.com)
