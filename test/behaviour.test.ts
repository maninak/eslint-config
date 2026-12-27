import type { Linter, Rule } from 'eslint'
import type { LintResult } from './helpers.js'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ESLint } from 'eslint'
import typescript from 'typescript'
import { describe, expect, it, vi } from 'vitest'
import { detectTailwindCssDialect } from '../src/features/css.js'
import {
  detectTailwindTheme,
  findTailwindInstall,
  resolveTailwindInstall,
} from '../src/features/tailwind.js'
import maninak from '../src/index.js'
import { getUnrepairedRule } from '../src/patch-antfu.js'
import { maninakPlugin } from '../src/plugin.js'
import {
  callAtDir,
  createCaseHelpers,
  lint,
  lintAndFix,
  lintAndFixRule,
  lintSuggestionLines,
  resolveRule,
} from './helpers.js'

const tsFixturePath = 'test/fixtures/typescript.ts'
const typeAwareFixturePath = 'test/fixtures/type-aware.ts'
const tsOptions = { typescript: { tsconfigPath: 'test/fixtures/tsconfig.json' } }

describe('type-aware rules fire when tsconfigPath is set', () => {
  it('ts/promise-function-async flags a non-async Promise-returning function', async () => {
    const results = await lint(typeAwareFixturePath, tsOptions)

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'ts/promise-function-async' }),
    )
  })
})

describe('a check with no fix errors and a fixable one warns', () => {
  it('a number assigned to an enum is an error under type-aware linting', async () => {
    const results = await lint(typeAwareFixturePath, tsOptions)

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'ts/no-unsafe-enum-assignment', severity: 2 }),
    )
  })

  it('a URL protocol compared without its colon warns, because --fix corrects it', async () => {
    const results = await lint(tsFixturePath)

    expect(results).toContainEqual(
      expect.objectContaining({
        ruleId: 'unicorn/no-invalid-url-protocol-comparison',
        severity: 1,
      }),
    )
  })
})

describe('an antfu error whose rule has a fix warns', () => {
  const file = 'test/fixtures/fixable-errors.ts'

  /** The severity of each `ruleId` finding in the fixture, under `configs`. */
  async function severitiesOf(
    ruleId: string,
    configs: Awaited<ReturnType<typeof maninak>>,
  ): Promise<number[]> {
    const eslint = new ESLint({ overrideConfigFile: true, overrideConfig: configs })
    const [result] = await eslint.lintFiles([file])

    return (result?.messages ?? [])
      .filter((message) => message.ruleId === ruleId)
      .map((message) => message.severity)
  }

  it('warns on a fixable finding antfu reports as an error', async () => {
    expect(await severitiesOf('yoda', await maninak())).toEqual([1])
  })

  it('keeps an error whose fix covers only a few of its findings', async () => {
    expect(await severitiesOf('eqeqeq', await maninak())).toEqual([2])
  })

  it("keeps the user's own block winning", async () => {
    const configs = await maninak({}, { rules: { yoda: 'error' } })

    expect(await severitiesOf('yoda', configs)).toEqual([2])
  })

  it("keeps a rule the user sets through antfu's overrides option", async () => {
    const configs = await maninak({ javascript: { overrides: { yoda: 'error' } } })

    expect(await severitiesOf('yoda', configs)).toEqual([2])
  })

  it('keeps an override written under the plugin name antfu renames', async () => {
    const configs = await maninak({
      typescript: { overrides: { '@typescript-eslint/no-array-constructor': 'error' } },
    })

    expect(await severitiesOf('ts/no-array-constructor', configs)).toEqual([2])
  })

  it('keeps a javascript override on TypeScript, which that block also covers', async () => {
    const configs = await maninak({ javascript: { overrides: { 'no-var': 'error' } } })

    expect(await severitiesOf('no-var', configs)).toEqual([2])
  })

  it('still lowers a rule a javascript override turns off, on TypeScript', async () => {
    const configs = await maninak({ javascript: { overrides: { 'no-var': 'off' } } })

    expect(await severitiesOf('no-var', configs)).toEqual([1])
  })

  it("lowers a rule another integration's overrides option names", async () => {
    const configs = await maninak({ vue: { overrides: { yoda: 'error' } } })

    expect(await severitiesOf('yoda', configs)).toEqual([1])
  })
})

describe('type-aware rules auto-activate when tsconfig.json sits at cwd', () => {
  it('ts/promise-function-async fires without an explicit tsconfigPath', async () => {
    const results = await callAtDir(
      'test/fixtures/multi-ts',
      async () => await lint('src/source.ts'),
    )

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'ts/promise-function-async' }),
    )
  })
})

describe("the preset's type-aware overrides survive a user-supplied typescript option", () => {
  // The factory deep-merges the preset's `typescript` options with the user's, since a shallow
  // spread would drop every preset override the moment a consumer sets `tsconfigPath`
  it('ts/no-confusing-void-expression ignores arrow shorthand', async () => {
    const rule = await resolveRule(tsFixturePath, 'ts/no-confusing-void-expression', tsOptions)

    expect(rule).toMatchObject(['warn', { ignoreArrowShorthand: true }])
  })
})

describe('the prettier disable set still reaches plain TypeScript', () => {
  // The rule is off only because eslint-config-prettier's set is spread into a later block.
  // Dropping that spread brings every prettier-conflicting rule back on .ts files.
  it('unicorn/number-literal-case stays off on a lowercase hex literal', async () => {
    const results = await lint('test/fixtures/optouts/hex.ts')
    const matching = results.filter(
      (finding) => finding.ruleId === 'unicorn/number-literal-case',
    )

    expect(matching).toEqual([])
  })
})

describe('tsconfigPath as an array unlocks non-standard tsconfig names', () => {
  async function lintMultiTs(file: string): Promise<Awaited<ReturnType<typeof lint>>> {
    return await callAtDir('test/fixtures/multi-ts', async () => {
      return await lint(file, {
        typescript: { tsconfigPath: ['./tsconfig.json', './tsconfig.wdio.json'] },
      })
    })
  }

  it('type-aware rules fire on files covered by the first tsconfig', async () => {
    const results = await lintMultiTs('src/source.ts')

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'ts/promise-function-async' }),
    )
  })

  it('type-aware rules fire on files covered only by a non-standard tsconfig', async () => {
    const results = await lintMultiTs('e2e/spec.ts')

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'ts/promise-function-async' }),
    )
  })
})

describe('maninak/prefer-concise-async-arrow', () => {
  /*
   * Prettier always expands `async () => { await expr }` to multiline. The concise form
   * `async () => await expr` is semantically equivalent and prettier leaves it alone.
   * The rule auto-fixes in the right direction so prettier/prettier stops firing.
   */
  const fixturePath = 'test/fixtures/inline-callback.ts'
  const ruleId = 'maninak/prefer-concise-async-arrow'

  const { caseHasViolation } = createCaseHelpers(fixturePath, ruleId)

  it('fires on a single-await block body (at warn severity)', async () => {
    const results = await lint(fixturePath)

    expect(results).toContainEqual(expect.objectContaining({ ruleId, severity: 1 }))
  })

  it('does NOT fire when the block body has more than one statement', async () => {
    const results = await lint(fixturePath)

    expect(caseHasViolation(results, 'multi-statement')).toBe(false)
  })

  it('still fires (reports) when a comment sits inside the block', async () => {
    const results = await lint(fixturePath)

    expect(caseHasViolation(results, 'comment-inside')).toBe(true)
  })

  it('auto-fixes to the concise form prettier accepts without rewriting', async () => {
    const fixed = await lintAndFix(fixturePath)

    expect(fixed).toContain('async () => await initGitRepo()')
    expect(fixed).not.toContain('{ await initGitRepo() }')
  })

  it('preserves the return-type annotation and typed params in the fix', async () => {
    const fixed = await lintAndFix(fixturePath)

    // Body-only replacement keeps `: Promise<void>` and the typed param, which a from-scratch
    // reconstruction of the node from `node.params` would drop
    expect(fixed).toContain('async (): Promise<void> => await teardown()')
    expect(fixed).toContain('async (count: number): Promise<void> => await consume(count)')
  })

  it('does NOT fix (keeps the block) when that would drop an inner comment', async () => {
    const fixed = await lintAndFix(fixturePath)

    expect(fixed).toContain('// keep this note')
    expect(fixed).not.toContain('async () => await boot()')
  })

  it('reaches a fixed point (a second fix pass changes nothing)', async () => {
    const fixed = await lintAndFix(fixturePath)
    const settledPath = 'test/fixtures/async-arrow-settled.ts'
    writeFileSync(settledPath, fixed)

    try {
      const refixed = await lintAndFix(settledPath)

      expect(refixed).toBe(fixed)
    } finally {
      rmSync(settledPath, { force: true })
    }
  })
})

describe('vue rules fire on .vue files when vue is a consumer dep', () => {
  async function lintVue(): Promise<Awaited<ReturnType<typeof lint>>> {
    return await callAtDir(
      'test/fixtures/vue-project',
      async () => await lint('Component.vue'),
    )
  }

  it('vue/define-props-declaration flags the runtime (non-type-based) form (at warn severity)', async () => {
    const results = await lintVue()

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'vue/define-props-declaration', severity: 1 }),
    )
  })
})

describe('framework detection scans workspace sub-packages, not just the root', () => {
  /*
   * The fixture is a pnpm workspace whose root package.json declares no framework, with `vue`
   * and `nuxt` in `packages/web`, so a plain `maninak()` must find them across the workspace.
   */
  async function lintMonorepoVue(): Promise<Awaited<ReturnType<typeof lint>>> {
    return await callAtDir(
      'test/fixtures/monorepo-vue',
      async () => await lint('packages/web/Component.vue'),
    )
  }

  it('enables Vue rules when vue is declared only in a sub-package', async () => {
    const results = await lintMonorepoVue()

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'vue/define-props-declaration' }),
    )
  })

  it('disables vue/no-undef-components when nuxt is present in the workspace', async () => {
    const results = await lintMonorepoVue()
    const undef = results.filter((finding) => finding.ruleId === 'vue/no-undef-components')

    expect(undef).toEqual([])
  })

  it('keeps vue/no-undef-components ON for a plain (non-nuxt) Vue project', async () => {
    // This pairs with the nuxt-off case above to keep it non-vacuous. The identical
    // undefined-component construct MUST still report in a Vue project without nuxt.
    const results = await callAtDir(
      'test/fixtures/vue-project',
      async () => await lint('UndefComponent.vue'),
    )

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'vue/no-undef-components' }),
    )
  })

  it('exempts a nested Nuxt convention file (pages/) from vue/multi-word-component-names', async () => {
    // Nuxt turns vue/multi-word-component-names off for its convention files with
    // root-anchored globs, which must be broadened for a Nuxt app in a sub-package
    // (packages/web here), or `pages/index.vue` gets flagged with a name it cannot change
    const results = await callAtDir(
      'test/fixtures/monorepo-vue',
      async () => await lint('packages/web/pages/index.vue'),
    )
    const flagged = results.filter(
      (finding) => finding.ruleId === 'vue/multi-word-component-names',
    )

    expect(flagged).toEqual([])
  })
})

describe('jsdoc/require-jsdoc (opt-in via requireJsdocInUtils)', () => {
  const jsdocOpts = { requireJsdocInUtils: true }

  it('does not require @param or @returns (description alone is enough)', async () => {
    const results = await callAtDir(
      'test/fixtures/jsdoc-project',
      async () => await lint('src/utils/exports.ts', jsdocOpts),
    )
    // The `tagless` export starts around line 23, and no jsdoc rule should complain about it
    const onTagless = results.filter(
      (result) => result.line >= 23 && (result.ruleId?.startsWith('jsdoc/') ?? false),
    )

    expect(onTagless).toEqual([])
  })

  it('does NOT fire by default (option off)', async () => {
    const results = await callAtDir(
      'test/fixtures/jsdoc-project',
      async () => await lint('src/utils/exports.ts'),
    )
    const matching = results.filter((result) => result.ruleId === 'jsdoc/require-jsdoc')

    expect(matching).toEqual([])
  })
})

describe('requireJsdoc accepts an options object', () => {
  async function lintJsdocFixture(
    file: string,
    options: Parameters<typeof maninak>[0],
  ): Promise<Awaited<ReturnType<typeof lint>>> {
    return await callAtDir(
      'test/fixtures/jsdoc-project',
      async () => await lint(file, options),
    )
  }

  function requireJsdocOf(results: Awaited<ReturnType<typeof lint>>): LintResult[] {
    return results.filter((finding) => finding.ruleId === 'jsdoc/require-jsdoc')
  }

  it('`files` enforces on a directory the defaults never reach', async () => {
    const results = await lintJsdocFixture('src/domain/service.ts', {
      requireJsdoc: { files: ['src/domain/**/*.ts'] },
    })

    expect(requireJsdocOf(results)).toHaveLength(1)
  })

  it('`files` REPLACES the defaults, so utils/ stops being enforced', async () => {
    const results = await lintJsdocFixture('src/utils/exports.ts', {
      requireJsdoc: { files: ['src/domain/**/*.ts'] },
    })

    expect(requireJsdocOf(results)).toEqual([])
  })

  it('`extraFiles` enforces on the defaults AND the extra globs', async () => {
    const options = { requireJsdoc: { extraFiles: ['src/domain/**/*.ts'] } }
    const onUtils = await lintJsdocFixture('src/utils/exports.ts', options)
    const onDomain = await lintJsdocFixture('src/domain/service.ts', options)

    expect(requireJsdocOf(onUtils)).toHaveLength(1)
    expect(requireJsdocOf(onDomain)).toHaveLength(1)
  })

  it("`severity: 'error'` reports at error severity", async () => {
    const results = await lintJsdocFixture('src/utils/exports.ts', {
      requireJsdoc: { severity: 'error' },
    })

    expect(requireJsdocOf(results)).toEqual([expect.objectContaining({ severity: 2 })])
  })

  it('defaults to warn severity', async () => {
    const results = await lintJsdocFixture('src/utils/exports.ts', { requireJsdoc: true })

    expect(requireJsdocOf(results)).toEqual([expect.objectContaining({ severity: 1 })])
  })

  it('`description: false` drops jsdoc/require-description', async () => {
    const [enabled, dropped] = await callAtDir('test/fixtures/jsdoc-project', async () => {
      return [
        await resolveRule('src/utils/exports.ts', 'jsdoc/require-description', {
          requireJsdoc: true,
        }),
        await resolveRule('src/utils/exports.ts', 'jsdoc/require-description', {
          requireJsdoc: { description: false },
        }),
      ]
    })

    expect(enabled).toEqual(['warn'])
    expect(dropped).toBeUndefined()
  })

  it('`require` merges over the defaults rather than replacing them', async () => {
    const rule = await callAtDir(
      'test/fixtures/jsdoc-project',
      async () =>
        await resolveRule('src/utils/exports.ts', 'jsdoc/require-jsdoc', {
          requireJsdoc: { require: { ArrowFunctionExpression: true } },
        }),
    )

    expect(rule).toMatchObject([
      'warn',
      {
        publicOnly: true,
        require: {
          FunctionDeclaration: true,
          MethodDefinition: true,
          ClassDeclaration: true,
          ArrowFunctionExpression: true,
          FunctionExpression: false,
        },
      },
    ])
  })

  it('exempts a test file even when the caller-supplied glob matches it', async () => {
    const results = await lintJsdocFixture('src/domain/service.test.ts', {
      requireJsdoc: { files: ['src/domain/**/*.ts'], severity: 'error' },
    })
    const jsdocFindings = results.filter(
      (finding) => finding.ruleId?.startsWith('jsdoc/') ?? false,
    )

    expect(jsdocFindings).toEqual([])
  })

  it('honours the deprecated requireJsdocInUtils alias', async () => {
    const results = await lintJsdocFixture('src/utils/exports.ts', {
      requireJsdocInUtils: true,
    })

    expect(requireJsdocOf(results)).toHaveLength(1)
  })

  it('requireJsdoc wins over the deprecated alias', async () => {
    const results = await lintJsdocFixture('src/utils/exports.ts', {
      requireJsdoc: false,
      requireJsdocInUtils: true,
    })

    expect(requireJsdocOf(results)).toEqual([])
  })
})

describe('filenameCase enforces a naming convention', () => {
  /*
   * A wrong Vue/Nuxt carve-out flags `pages/`, `app.vue` and `[id].vue`, and "fixing" those
   * breaks the app's routes.
   */
  const ruleId = 'unicorn/filename-case'

  async function lintPlain(
    file: string,
    options: Parameters<typeof maninak>[0] = { filenameCase: true },
  ): Promise<Awaited<ReturnType<typeof lint>>> {
    return await callAtDir(
      'test/fixtures/filename-case',
      async () => await lint(file, options),
    )
  }

  async function lintNuxt(
    file: string,
    options: Parameters<typeof maninak>[0] = { filenameCase: true },
  ): Promise<Awaited<ReturnType<typeof lint>>> {
    return await callAtDir(
      'test/fixtures/filename-case-nuxt',
      async () => await lint(file, options),
    )
  }

  function caseFindings(results: Awaited<ReturnType<typeof lint>>): LintResult[] {
    return results.filter((finding) => finding.ruleId === ruleId)
  }

  it('flags a kebab-case .ts file', async () => {
    const results = await lintPlain('kebab-case.ts')

    expect(caseFindings(results)).toEqual([expect.objectContaining({ ruleId, severity: 2 })])
  })

  it('accepts a camelCase .ts file', async () => {
    const results = await lintPlain('camelCase.ts')

    expect(caseFindings(results)).toEqual([])
  })

  it('accepts all-lowercase single words, so index.ts and noise.ts pass', async () => {
    const onIndex = await lintPlain('index.ts')
    const onNoise = await lintPlain('noise.ts')

    expect(caseFindings(onIndex)).toEqual([])
    expect(caseFindings(onNoise)).toEqual([])
  })

  it('judges a multi-dot name on its leading segment only', async () => {
    const onCompliant = await lintPlain('foo.test.ts')
    const onOffending = await lintPlain('pack-io.worker.ts')

    expect(caseFindings(onCompliant)).toEqual([])
    expect(caseFindings(onOffending)).toEqual([
      expect.objectContaining({
        ruleId,
        message: expect.stringContaining('packIo.worker.ts') as unknown as string,
      }),
    ])
  })

  it('does NOT exempt pages/ when the consumer has no Vue or Nuxt dependency', async () => {
    const results = await lintPlain('pages/route-name.ts')

    expect(caseFindings(results)).toEqual([expect.objectContaining({ ruleId })])
  })

  it('does NOT fire by default (option off)', async () => {
    const results = await lintPlain('kebab-case.ts', {})

    expect(caseFindings(results)).toEqual([])
  })

  it('flags a kebab-case .vue component', async () => {
    const results = await lintNuxt('kebab-case.vue')

    expect(caseFindings(results)).toEqual([expect.objectContaining({ ruleId })])
  })

  it('accepts a PascalCase .vue component', async () => {
    const results = await lintNuxt('PascalCase.vue')

    expect(caseFindings(results)).toEqual([])
  })

  it.each([
    'app.vue',
    'error.vue',
    'nuxt.config.ts',
    'pages/foo-bar.vue',
    'pages/[id].vue',
    // Outside every carved-out directory, so this one is exempt purely by its brackets
    '[custom].vue',
    'server/api/some-handler.ts',
  ])('exempts the Nuxt convention path %s', async (file) => {
    const results = await lintNuxt(file)

    expect(caseFindings(results)).toEqual([])
  })

  it('still flags a non-convention file in a Nuxt project', async () => {
    const results = await lintNuxt('kebab-case.ts')

    expect(caseFindings(results)).toEqual([expect.objectContaining({ ruleId })])
  })

  it('`ts: false` disables the script block while .vue stays enforced', async () => {
    const options = { filenameCase: { ts: false } } as const
    const onScript = await lintNuxt('kebab-case.ts', options)
    const onComponent = await lintNuxt('kebab-case.vue', options)

    expect(caseFindings(onScript)).toEqual([])
    expect(caseFindings(onComponent)).toEqual([expect.objectContaining({ ruleId })])
  })

  it('`vue: false` disables the component block while .ts stays enforced', async () => {
    const options = { filenameCase: { vue: false } } as const
    const onScript = await lintNuxt('kebab-case.ts', options)
    const onComponent = await lintNuxt('kebab-case.vue', options)

    expect(caseFindings(onScript)).toEqual([expect.objectContaining({ ruleId })])
    expect(caseFindings(onComponent)).toEqual([])
  })

  it('honours a custom casing and severity', async () => {
    const results = await lintPlain('camelCase.ts', {
      filenameCase: { ts: 'kebabCase', severity: 'warn' },
    })

    expect(caseFindings(results)).toEqual([expect.objectContaining({ ruleId, severity: 1 })])
  })

  it('honours extra ignore globs', async () => {
    const results = await lintPlain('kebab-case.ts', {
      filenameCase: { ignore: ['**/kebab-case.ts'] },
    })

    expect(caseFindings(results)).toEqual([])
  })
})

describe('markdown prose is soft-wrapped', () => {
  /*
   * Prettier's default `proseWrap: 'preserve'` enforces nothing, so the preset sets `never`
   * and one paragraph, list item or table row is one source line.
   */
  const fixturePath = 'test/fixtures/prose-wrap.md'

  it('flags a hand-wrapped paragraph and a hand-wrapped list item', async () => {
    const results = await lint(fixturePath)
    const formatting = results.filter((finding) => finding.ruleId === 'prettier/prettier')

    expect(formatting.map((finding) => finding.line)).toEqual([3, 7])
  })

  it('yields to the prettier option', async () => {
    const results = await lint(fixturePath, { prettier: { proseWrap: 'preserve' } })

    expect(results.filter((finding) => finding.ruleId === 'prettier/prettier')).toEqual([])
  })
})

describe('ts/switch-exhaustiveness-check counts a default clause as no coverage', () => {
  /*
   * A `default:` must not cover a missing union member, or a new variant silently takes
   * whatever `default:` does. The pinned typescript-eslint defaults
   * `considerDefaultExhaustiveForUnions` to `false`, so a bump that flips it fails here.
   */
  const fixturePath = 'test/fixtures/switch-exhaustiveness.ts'

  it('reports the missing union member even when a default clause is present', async () => {
    const results = await lint(fixturePath, tsOptions)
    const findings = results.filter(
      (finding) => finding.ruleId === 'ts/switch-exhaustiveness-check',
    )

    expect(findings.map((finding) => finding.line)).toEqual([13, 24])
  })
})

describe('sortImports extends the import ordering without restating it', () => {
  /*
   * ESLint REPLACES a rule's options on override, so a hand-added group means copying the
   * preset's whole ordering. These lock in that a custom group splices in while everything
   * else stays owned by the preset.
   */
  const ruleId = 'perfectionist/sort-imports'
  const extensionInternal = {
    groupName: 'extension-internal',
    elementNamePattern: '^extension(?:Utils|Helpers)/',
  }

  it('keeps every preset option the consumer did not name', async () => {
    const rule = await resolveRule(tsFixturePath, ruleId, {
      sortImports: { customGroups: [{ ...extensionInternal, after: 'value-external' }] },
    })

    expect(rule?.[0]).toBe('warn')
    expect(rule?.[1]).toMatchObject({
      internalPattern: ['^@/', '^~/'],
      newlinesBetween: 'ignore',
      newlinesInside: 'ignore',
      order: 'asc',
      type: 'natural',
    })
  })

  it('splices the custom group in after the named preset group', async () => {
    const rule = await resolveRule(tsFixturePath, ruleId, {
      sortImports: { customGroups: [{ ...extensionInternal, after: 'value-external' }] },
    })
    const groups = (rule?.[1] as { groups: unknown[] }).groups

    expect(groups).toEqual([
      'type-import',
      ['type-parent', 'type-sibling', 'type-index', 'type-internal'],
      'value-builtin',
      'value-external',
      'extension-internal',
      'value-internal',
      ['value-parent', 'value-sibling', 'value-index'],
      'side-effect',
      'ts-equals-import',
      'unknown',
    ])
  })

  it('splices before the named preset group when `before` is used', async () => {
    const rule = await resolveRule(tsFixturePath, ruleId, {
      sortImports: { customGroups: [{ ...extensionInternal, before: 'value-internal' }] },
    })
    const groups = (rule?.[1] as { groups: unknown[] }).groups

    expect(groups[4]).toBe('extension-internal')
    expect(groups[5]).toBe('value-internal')
  })

  it('places a group with no `after`/`before` just ahead of the `unknown` catch-all', async () => {
    const rule = await resolveRule(tsFixturePath, ruleId, {
      sortImports: { customGroups: [extensionInternal] },
    })
    const groups = (rule?.[1] as { groups: unknown[] }).groups

    expect(groups.at(-2)).toBe('extension-internal')
    expect(groups.at(-1)).toBe('unknown')
  })

  it('finds a target nested inside one of the preset bundles', async () => {
    // `value-sibling` only exists inside the ['value-parent', 'value-sibling', 'value-index']
    // bundle, so a placement naming it must look through nested entries, not just top-level
    const rule = await resolveRule(tsFixturePath, ruleId, {
      sortImports: { customGroups: [{ ...extensionInternal, after: 'value-sibling' }] },
    })
    const groups = (rule?.[1] as { groups: unknown[] }).groups
    const insertedAt = groups.indexOf('extension-internal')

    expect(groups[insertedAt - 1]).toEqual(['value-parent', 'value-sibling', 'value-index'])

    expect(groups[insertedAt + 1]).toBe('side-effect')
  })

  it('strips the placement keys before handing the group to perfectionist', async () => {
    const rule = await resolveRule(tsFixturePath, ruleId, {
      sortImports: { customGroups: [{ ...extensionInternal, after: 'value-external' }] },
    })
    const { customGroups } = rule?.[1] as { customGroups: Record<string, unknown>[] }

    expect(customGroups).toEqual([extensionInternal])
  })

  it('replaces internalPattern when given', async () => {
    const rule = await resolveRule(tsFixturePath, ruleId, {
      sortImports: { internalPattern: ['^#/'] },
    })

    expect(rule?.[1]).toMatchObject({ internalPattern: ['^#/'] })
  })

  it('throws when a custom group name collides with one already in the ordering', async () => {
    async function build(): Promise<unknown> {
      return await maninak({
        sortImports: {
          customGroups: [{ ...extensionInternal, groupName: 'value-internal' }],
        },
      })
    }

    await expect(build).rejects.toThrow(/"value-internal" collides with a group already/)
  })

  it('throws when a placement names a group the preset does not have', async () => {
    async function build(): Promise<unknown> {
      return await maninak({
        sortImports: { customGroups: [{ ...extensionInternal, after: 'value-nonsense' }] },
      })
    }

    await expect(build).rejects.toThrow(/"value-nonsense", which is not one of the preset/)
  })

  it('makes a monorepo-internal alias layout legal on real code', async () => {
    const fixture = 'test/fixtures/sort-imports/unsorted.ts'
    const withoutGroup = await lint(fixture)
    const withGroup = await lint(fixture, {
      sortImports: { customGroups: [{ ...extensionInternal, after: 'value-external' }] },
    })

    function sortFindings(results: Awaited<ReturnType<typeof lint>>): LintResult[] {
      return results.filter((finding) => finding.ruleId === ruleId)
    }

    expect(sortFindings(withoutGroup)).toEqual([expect.objectContaining({ ruleId })])
    expect(sortFindings(withGroup)).toEqual([])
  })
})

describe('maninak/jsdoc-oneline', () => {
  const fixturePath = 'test/fixtures/jsdoc-oneline.ts'
  const ruleId = 'maninak/jsdoc-oneline'
  const expected = '/** Copies the sandbox identity into `altNodeHomePath`. */'

  const { caseHasViolation } = createCaseHelpers(fixturePath, ruleId)

  const malformed = [
    'multiline-clean',
    'multiline-extra-spaces',
    'dangling-close',
    'no-inner-spaces',
    'double-leading-space',
    'missing-trailing-space',
  ]

  for (const caseName of malformed) {
    it(`flags the ${caseName} block`, async () => {
      const results = await lint(fixturePath)

      expect(caseHasViolation(results, caseName)).toBe(true)
    })
  }

  it('leaves a tag-bearing block untouched', async () => {
    const results = await lint(fixturePath)

    expect(caseHasViolation(results, 'keep-tagged')).toBe(false)
  })

  it('leaves a multi-paragraph block untouched', async () => {
    const results = await lint(fixturePath)

    expect(caseHasViolation(results, 'keep-multiparagraph')).toBe(false)
  })

  it('leaves a block untouched when its one-line form would exceed the print width', async () => {
    const results = await lint(fixturePath)

    expect(caseHasViolation(results, 'keep-too-long')).toBe(false)
  })

  it('auto-fix collapses every malformed variant to the same one-line form', async () => {
    const fixed = await lintAndFix(fixturePath)
    const occurrences = fixed.split('\n').filter((line) => line.trim() === expected)

    // All six malformed cases must collapse to the identical single-line comment
    expect(occurrences).toHaveLength(6)
    // The tag-bearing and multi-paragraph blocks must remain multiline (still contain ` * `)
    expect(fixed).toContain('* @param x the input value')
    expect(fixed).toContain('* Second paragraph of the description.')
    // The too-long block must also stay multiline (fix would have overflowed the print width)
    expect(fixed).toContain('* This description is deliberately long enough')
  })

  it('reaches a fixed point (a second fix pass changes nothing)', async () => {
    const fixed = await lintAndFix(fixturePath)
    const settledPath = 'test/fixtures/jsdoc-oneline-settled.ts'
    writeFileSync(settledPath, fixed)

    try {
      const refixed = await lintAndFix(settledPath)

      expect(refixed).toBe(fixed)
    } finally {
      rmSync(settledPath, { force: true })
    }
  })
})

describe('maninak/jsdoc-max-len', () => {
  const fixturePath = 'test/fixtures/jsdoc-max-len.ts'
  const ruleId = 'maninak/jsdoc-max-len'
  const a50 = 'a'.repeat(50)
  const b50 = 'b'.repeat(50)

  const { caseHasViolation } = createCaseHelpers(fixturePath, ruleId)

  const c50 = 'c'.repeat(50)
  const d50 = 'd'.repeat(50)
  const f50 = 'f'.repeat(50)
  const g50 = 'g'.repeat(50)
  const h50 = 'h'.repeat(50)
  const i50 = 'i'.repeat(50)
  const j50 = 'j'.repeat(50)
  const k50 = 'k'.repeat(50)

  const fireCases = [
    'wrap-oneline-fire',
    'wrap-param-fire',
    'wrap-prose-fire',
    'wrap-paragraph-fire',
    'wrap-above-url-fire',
    'wrap-oneline-indented-fire',
    'wrap-inline-tag-fire',
    'wrap-over-long-span-fire',
  ]

  for (const caseName of fireCases) {
    it(`flags the overflowing ${caseName} block`, async () => {
      const results = await lint(fixturePath)

      expect(caseHasViolation(results, caseName)).toBe(true)
    })
  }

  const keepCases = [
    'short-ok',
    'keep-fence-ok',
    'keep-example-ok',
    'keep-table-ok',
    'keep-url-ok',
    'keep-trailing-ok',
    'keep-inline-closer-ok',
  ]

  for (const caseName of keepCases) {
    it(`leaves the ${caseName} block untouched`, async () => {
      const results = await lint(fixturePath)

      expect(caseHasViolation(results, caseName)).toBe(false)
    })
  }

  it('auto-fix rewrites a too-long one-line block as an exact multiline block', async () => {
    const fixed = await lintAndFix(fixturePath)

    expect(fixed).toContain(`/**\n * ${a50}\n * ${b50}\n */`)
  })

  it('auto-fix keeps the original indent when expanding an indented one-line block', async () => {
    const fixed = await lintAndFixRule(fixturePath, ruleId)

    expect(fixed).toContain(`{\n  /**\n   * ${j50}\n   * ${k50}\n   */`)
  })

  it('auto-fix wraps a long @param line, keeping the tag on the first line', async () => {
    const fixed = await lintAndFix(fixturePath)

    expect(fixed).toContain(` * @param foo ${a50}\n * ${b50} more`)
  })

  it('auto-fix keeps an inline tag whole when the wrap lands on it', async () => {
    const fixed = await lintAndFixRule(fixturePath, ruleId)

    expect(fixed).toContain(
      ' * This line reaches almost to the column limit and then holds\n * {@link SomeType | a piped link text} and more.\n',
    )
  })

  it('auto-fix wraps a span too long for any line at its own spaces', async () => {
    const fixed = await lintAndFixRule(fixturePath, ruleId)

    expect(fixed).toContain(
      ' * This line holds `a span of inline code that is far too long to fit on any single line of a\n * comment under the limit` and more.\n',
    )
  })

  it('auto-fix wraps a long prose line so the opening words now fit the limit', async () => {
    const fixed = await lintAndFix(fixturePath)
    const proseLine = fixed
      .split('\n')
      .find((line) => line.includes('This description line is deliberately written'))

    // The original prose line is 123 columns. After wrapping, the line carrying its opening
    // words must fit the limit. Word preservation is locked by the exact one-line and @param
    // assertions above.
    expect(Boolean(proseLine && proseLine.length <= 95)).toBe(true)
  })

  it('auto-fix reflows the paragraph rather than stranding the overflow alone', async () => {
    /*
     * Wrapping each over-long line by itself leaves an orphan word or two under a full line,
     * because the words below the break never move up. The whole run must repack, so
     * `eeeeeeeeee` rides up onto the line with room for it.
     */
    const fixed = await lintAndFix(fixturePath)

    expect(fixed).toContain(`/**\n * ${c50}\n * ${d50} eeeeeeeeee\n */`)
  })

  it('auto-fix never merges a following bullet into the paragraph above it', async () => {
    const fixed = await lintAndFix(fixturePath)

    expect(fixed).toContain(
      `/**\n * ${f50}\n * ${g50}\n * - a bullet that must not be merged into the paragraph above\n */`,
    )
  })

  it('auto-fix still wraps the line above an unwrappable URL', async () => {
    /*
     * The URL line cannot be wrapped at all, and absorbing it into the run would make the
     * whole paragraph unwrappable, so the perfectly wrappable line above it would silently
     * stop being fixed. The run has to stop at that line instead.
     */
    const fixed = await lintAndFix(fixturePath)

    expect(fixed).toContain(
      `/**\n * ${h50}\n * ${i50}\n * https://example.com/another/really/long/path/segment/with/no/spaces/at/all/that/cannot/wrap/ok\n */`,
    )
  })

  it('keeps the deliberately-skipped long lines byte-for-byte', async () => {
    const fixed = await lintAndFix(fixturePath)

    expect(fixed).toContain(
      'const veryLongVariableName = someFunction(withArgs, thatPush, thisCodeLine, wellPastNinetyFive)',
    )

    expect(fixed).toContain(
      'https://example.com/some/really/long/path/segment/that/has/no/spaces/and/cannot/be/wrapped/at/all',
    )
    // The trailing block comment is not converted to multiline (code precedes it on the line)
    expect(fixed).toContain('export const _trailing = 1 /**')
  })

  it('reaches a fixed point (a second fix pass changes nothing)', async () => {
    const fixed = await lintAndFix(fixturePath)
    const settledPath = 'test/fixtures/jsdoc-max-len-settled.ts'
    writeFileSync(settledPath, fixed)

    try {
      const refixed = await lintAndFix(settledPath)

      expect(refixed).toBe(fixed)
    } finally {
      rmSync(settledPath, { force: true })
    }
  })
})

describe('maninak/comment-format', () => {
  const ruleId = 'maninak/comment-format'
  const fixture = 'test/fixtures/comment-format.ts'
  const fixed = 'test/fixtures/comment-format.fixed.ts'
  const vueDir = 'test/fixtures/vue-project'
  const cssDir = 'test/fixtures/css-comment-format'
  const cssRuleId = 'maninak/css-comment-format'

  /** The `@case` names of `file` holding a finding of `rule`, under the default width. */
  async function listReportedCases(
    file: string,
    rule: string,
    options?: Parameters<typeof lint>[1],
  ): Promise<string[]> {
    const results = await lint(file, options)
    const { caseHasViolation } = createCaseHelpers(file, rule)
    const names = [...readFileSync(file, 'utf-8').matchAll(/@case (\S+)/g)].map(
      (match) => match[1]!,
    )

    return names.filter((name) => caseHasViolation(results, name))
  }

  /** Runs every fixer of the preset on `text` twice, returning both results. */
  async function fixTwiceWithFullPreset(
    text: string,
    filePath: string,
  ): Promise<{ first: string; second: string }> {
    const eslint = new ESLint({
      overrideConfigFile: true,
      overrideConfig: await maninak(),
      fix: true,
    })
    const [firstRun] = await eslint.lintText(text, { filePath })
    const first = firstRun?.output ?? text
    const [secondRun] = await eslint.lintText(first, { filePath })

    return { first, second: secondRun?.output ?? first }
  }

  it.each([
    { kind: 'line', open: '', prefix: '// ', close: '' },
    { kind: 'JSDoc', open: '/**\n', prefix: ' * ', close: ' */\n' },
  ])('never joins a label line to the $kind comment above it', async (comment) => {
    const { open, prefix, close } = comment
    const words = 'word '.repeat(18).trim()
    function buildSource(lines: string[]): string {
      const body = lines.map((line) => `${prefix}${line}\n`).join('')
      return `${open}${body}${close}export const one = 1\n`
    }

    const { first, second } = await fixTwiceWithFullPreset(
      buildSource([`${words} overflows here`, 'known-limit: a label']),
      'some.js',
    )

    expect(first).toBe(buildSource([words, 'overflows here', 'known-limit: a label']))
    expect(second).toBe(first)
  })

  it('rewrites the script fixture to the exact expected output', async () => {
    const output = await lintAndFixRule(fixture, ruleId)

    expect(output).toBe(readFileSync(fixed, 'utf-8'))
  })

  it('reaches a fixed point, leaving only the lines a person must shorten', async () => {
    const output = await lintAndFixRule(fixed, ruleId)

    expect(output).toBe(readFileSync(fixed, 'utf-8'))
    expect(await listReportedCases(fixed, ruleId)).toEqual([
      'long-line-directive-reports',
      'long-block-directive-reports',
      'trailing-reports',
      'table-reports',
      'code-reports',
      'arrow-reports',
      'long-span-reports',
      'mixed-stars-report',
      'emphasis-star-reports',
      'wrap-would-form-a-directive',
      'wrap-would-form-a-ts-directive',
    ])
  })

  it('does not fight the rest of the preset on a script file', async () => {
    const { first, second } = await fixTwiceWithFullPreset(
      readFileSync(fixture, 'utf-8'),
      fixture,
    )

    expect(first).toContain(
      '// A walk on from a held picture keeps its full deadline, so held-down keys never freeze\n// the view\n',
    )

    expect(second).toBe(first)
  })

  it.each([
    { dir: '.', file: fixture, fixedFile: fixed, rule: ruleId },
    {
      dir: vueDir,
      file: 'CommentFormat.vue',
      fixedFile: 'CommentFormat.fixed.vue',
      rule: ruleId,
    },
    { dir: cssDir, file: 'comments.css', fixedFile: 'comments.fixed.css', rule: cssRuleId },
  ])(
    'keeps CRLF line endings when it rewrites $file',
    async ({ dir, file, fixedFile, rule }) => {
      const { output, expected } = await callAtDir(dir, async () => {
        const eslint = new ESLint({
          overrideConfigFile: true,
          overrideConfig: await maninak(),
          fix: (message) => message.ruleId === rule,
        })
        const [result] = await eslint.lintText(
          readFileSync(file, 'utf-8').replaceAll('\n', '\r\n'),
          { filePath: file },
        )

        return {
          output: result?.output,
          expected: readFileSync(fixedFile, 'utf-8').replaceAll('\n', '\r\n'),
        }
      })

      expect(output).toBe(expected)
    },
  )

  it('follows the print width', async () => {
    const reported = await listReportedCases(fixed, ruleId, { prettier: { printWidth: 200 } })

    expect(reported).toEqual(['mixed-stars-report', 'emphasis-star-reports'])
  })

  it('rewrites a .vue file to the exact expected output', async () => {
    const output = await callAtDir(
      vueDir,
      async () => await lintAndFixRule('CommentFormat.vue', ruleId),
    )

    expect(output).toBe(readFileSync(`${vueDir}/CommentFormat.fixed.vue`, 'utf-8'))
  })

  it('reaches a fixed point on a .vue file, leaving only lines a person must shorten', async () => {
    const { output, reported } = await callAtDir(vueDir, async () => ({
      output: await lintAndFixRule('CommentFormat.fixed.vue', ruleId),
      reported: await listReportedCases('CommentFormat.fixed.vue', ruleId),
    }))

    expect(output).toBe(readFileSync(`${vueDir}/CommentFormat.fixed.vue`, 'utf-8'))
    expect(reported).toEqual([
      'template-directives-stay',
      'template-markup-reports',
      'template-markup-attribute-reports',
      'template-attribute-only-reports',
      'template-bare-attribute-first-reports',
      'template-mid-line-tag-reports',
      'template-bound-attribute-reports',
      'template-trailing-reports',
    ])
  })

  it('reports commented-out markup as unwrappable, also a bound attribute led by `:`', async () => {
    const file = 'CommentFormat.fixed.vue'
    const messageIds = await callAtDir(vueDir, async () => {
      const eslint = new ESLint({ overrideConfigFile: true, overrideConfig: await maninak() })
      const [result] = await eslint.lintFiles([file])
      const { start, end } = createCaseHelpers(file, ruleId).getCaseArea(
        'template-bound-attribute-reports',
      )

      return (result?.messages ?? [])
        .filter(
          (message) =>
            message.ruleId === ruleId && message.line >= start && message.line <= end,
        )
        .map((message) => message.messageId)
    })

    expect(messageIds).toEqual(['cannotWrap'])
  })

  it('does not fight prettier-vue or vue-scoped-css on a .vue file', async () => {
    const { first, second } = await callAtDir(
      vueDir,
      async () =>
        await fixTwiceWithFullPreset(
          readFileSync('CommentFormat.vue', 'utf-8'),
          'CommentFormat.vue',
        ),
    )

    expect(first).toContain(
      '  <!--\n    This template comment runs past the ninety-five column limit, so it takes the block shape.\n  -->',
    )

    expect(first).toContain('/*\n * Text on the opener\n * and no stars below it\n */')
    expect(second).toBe(first)
  })

  it('rewrites a .css file to the exact expected output and a fixed point', async () => {
    const { output, refixed } = await callAtDir(cssDir, async () => ({
      output: await lintAndFixRule('comments.css', cssRuleId),
      refixed: await lintAndFixRule('comments.fixed.css', cssRuleId),
    }))
    const expected = readFileSync(`${cssDir}/comments.fixed.css`, 'utf-8')

    expect(output).toBe(expected)
    expect(refixed).toBe(expected)
  })

  it('reports the .css lines a person must shorten, at the print width', async () => {
    const { reported, wide } = await callAtDir(cssDir, async () => ({
      reported: await listReportedCases('comments.fixed.css', cssRuleId),
      wide: await lint('comments.fixed.css', { prettier: { printWidth: 200 } }),
    }))

    expect(reported).toEqual(['code-after-reports', 'long-directive-reports'])
    expect(wide.filter((result) => result.ruleId === cssRuleId)).toEqual([])
  })

  it('leaves an unclosed .css comment alone, keeping its last words', async () => {
    const eslint = new ESLint({
      overrideConfigFile: true,
      overrideConfig: await maninak(),
      fix: (message) => message.ruleId === cssRuleId,
    })
    const css = `.a { color: red; }\n/* ${'word '.repeat(19)}end\nlast line`
    const [result] = await callAtDir(
      cssDir,
      async () => await eslint.lintText(css, { filePath: 'unclosed.css' }),
    )

    expect(result?.output).toBeUndefined()
    expect(result?.messages.filter((message) => message.ruleId === cssRuleId)).toEqual([])
  })

  it('wraps a comment in Tailwind CSS, which runs on a different grammar', async () => {
    const eslint = new ESLint({
      overrideConfigFile: true,
      overrideConfig: await maninak({ tailwind: false }),
      fix: (message) => message.ruleId === cssRuleId,
    })
    const css = `@import 'tailwindcss';\n@custom-variant dark (&:where(.dark, .dark *));\n\n/* ${'word '.repeat(19)}end */\n`
    const [result] = await callAtDir(
      'test/fixtures/css-tailwind',
      async () => await eslint.lintText(css, { filePath: 'comment.css' }),
    )

    expect(result?.output).toBe(
      `@import 'tailwindcss';\n@custom-variant dark (&:where(.dark, .dark *));\n\n/*\n * ${'word '.repeat(17)}word\n * word end\n */\n`,
    )
  })
})

describe('padding-line-between-statements', async () => {
  const paddingFixturePath = 'test/fixtures/padding-line.ts'
  const rule = 'padding-line-between-statements'

  const { getCaseArea } = createCaseHelpers(paddingFixturePath, rule)

  const results = (await lint(paddingFixturePath)).filter((result) => result.ruleId === rule)

  function isLineInCase(line: number, caseName: string): boolean {
    const { start, end } = getCaseArea(caseName)
    return line >= start && line <= end
  }

  // ── always(directive, *) ───────────────────────────────────────────────────

  it('flags a missing blank line after a directive prologue', () => {
    expect(results.some((result) => isLineInCase(result.line, 'always-directive-fire'))).toBe(
      true,
    )
  })

  it('accepts a blank line after a directive prologue', () => {
    expect(results.some((result) => isLineInCase(result.line, 'always-directive-ok'))).toBe(
      false,
    )
  })

  // ── always(*, multiline-block-like) ───────────────────────────────────────

  it('flags a missing blank line before a multiline block-like statement', () => {
    expect(results.some((result) => isLineInCase(result.line, 'always-mlb-fire'))).toBe(true)
  })

  it('accepts a blank line before a multiline block-like statement', () => {
    expect(results.some((result) => isLineInCase(result.line, 'always-mlb-ok'))).toBe(false)
  })

  // ── any(*, if), relaxing always(*, MLB) for co-located early returns ──────

  it('does NOT require a blank line before an if block (co-located guard)', () => {
    expect(results.some((result) => isLineInCase(result.line, 'relax-if'))).toBe(false)
  })

  // ── any(singleline-const, for/while/do) ───────────────────────────────────

  it('does NOT require a blank line between a const and a for loop', () => {
    expect(results.some((result) => isLineInCase(result.line, 'relax-const-for'))).toBe(false)
  })

  it('does NOT require a blank line between a const and a while loop', () => {
    expect(results.some((result) => isLineInCase(result.line, 'relax-const-while'))).toBe(
      false,
    )
  })

  it('does NOT require a blank line between a const and a do-while loop', () => {
    expect(results.some((result) => isLineInCase(result.line, 'relax-const-do'))).toBe(false)
  })

  // ── any(singleline-let, multiline-block-like) ─────────────────────────────

  it('does NOT require a blank line between a let and a loop body', () => {
    expect(results.some((result) => isLineInCase(result.line, 'relax-let-mlb'))).toBe(false)
  })

  // ── any(*, function), relaxed for co-located declarations ─────────────────

  it('does NOT require a blank line between a const and its associated function', () => {
    expect(results.some((result) => isLineInCase(result.line, 'relax-const-fn'))).toBe(false)
  })

  it('does NOT require a blank line between a let and its associated function', () => {
    expect(results.some((result) => isLineInCase(result.line, 'relax-let-fn'))).toBe(false)
  })

  it('does NOT require a blank line when an interface precedes its function', () => {
    expect(results.some((result) => isLineInCase(result.line, 'relax-interface-fn'))).toBe(
      false,
    )
  })

  it('does NOT require a blank line when a type alias precedes its function', () => {
    expect(results.some((result) => isLineInCase(result.line, 'relax-type-fn'))).toBe(false)
  })

  // ── always(function, function) ────────────────────────────────────────────

  it('flags a missing blank line between consecutive function declarations', () => {
    expect(results.some((result) => isLineInCase(result.line, 'fire-fn-fn'))).toBe(true)
  })

  it('accepts a blank line between consecutive function declarations', () => {
    expect(results.some((result) => isLineInCase(result.line, 'ok-fn-fn'))).toBe(false)
  })

  // ── always(class, function) ───────────────────────────────────────────────

  it('flags a missing blank line between a class and a following function', () => {
    expect(results.some((result) => isLineInCase(result.line, 'fire-class-fn'))).toBe(true)
  })

  it('accepts a blank line between a class and a following function', () => {
    expect(results.some((result) => isLineInCase(result.line, 'ok-class-fn'))).toBe(false)
  })

  // ── always(expression, function) ─────────────────────────────────────────

  it('flags a missing blank line between a call expression and a function', () => {
    expect(results.some((result) => isLineInCase(result.line, 'fire-expression-fn'))).toBe(
      true,
    )
  })

  it('accepts a blank line between a call expression and a function', () => {
    expect(results.some((result) => isLineInCase(result.line, 'ok-expression-fn'))).toBe(false)
  })

  // ── always(multiline-expression, function) ────────────────────────────────

  it('flags a missing blank line between a multiline call and a function', () => {
    expect(
      results.some((result) => isLineInCase(result.line, 'fire-multiline-expression-fn')),
    ).toBe(true)
  })

  it('accepts a blank line between a multiline call and a function', () => {
    expect(
      results.some((result) => isLineInCase(result.line, 'ok-multiline-expression-fn')),
    ).toBe(false)
  })

  // ── regression guard ─────────────────────────────────────────────────────

  it('fires exactly 6 padding violations in the fixture (regression guard)', () => {
    expect(results).toHaveLength(6)
  })
})

describe('maninak/compact-return', () => {
  const fixturePath = 'test/fixtures/compact-return.ts'
  const ruleId = 'maninak/compact-return'

  const { caseHasViolation } = createCaseHelpers(fixturePath, ruleId)

  it('flags a blank line before return in a two-statement body', async () => {
    const results = await lint(fixturePath)

    expect(caseHasViolation(results, 'compact-blank-fire')).toBe(true)
  })

  it('accepts an already-compact two-statement body', async () => {
    const results = await lint(fixturePath)

    expect(caseHasViolation(results, 'compact-no-blank-ok')).toBe(false)
  })

  it('accepts a blank line before return in a three-statement body', async () => {
    const results = await lint(fixturePath)

    expect(caseHasViolation(results, 'noncompact-blank-ok')).toBe(false)
  })

  it('requires a blank line before return in a three-statement body without one', async () => {
    const results = await lint(fixturePath)

    expect(caseHasViolation(results, 'noncompact-no-blank-fire')).toBe(true)
  })

  it('treats a two-statement body as non-compact when the first statement is multiline', async () => {
    const results = await lint(fixturePath)

    expect(caseHasViolation(results, 'compact-multiline-prev-ok')).toBe(false)
  })

  it('ignores a return that is the first statement in its block', async () => {
    const results = await lint(fixturePath)

    expect(caseHasViolation(results, 'return-first-ok')).toBe(false)
  })

  it('does NOT flag a single-return switch case (the old always(*, return) footgun)', async () => {
    const results = await lint(fixturePath)

    expect(caseHasViolation(results, 'switch-case-return-ok')).toBe(false)
  })

  it('auto-fix collapses the compact blank', async () => {
    const fixed = await lintAndFix(fixturePath)

    expect(fixed).toMatch(/const _doubled = _x \* 2\n {2}return _doubled/)
    expect(fixed).toMatch(/const _tripled = _x \* 3\n\n {2}return _doubled \+ _tripled/)
  })

  it('fixes a compact blank with a standalone comment in the gap, keeping the comment', async () => {
    const fixed = await lintAndFix(fixturePath)

    // The blank line is removed but the standalone comment survives on its own line
    expect(fixed).toMatch(
      /const _doubled = _x \* 2\n {2}\/\/ keep this explanation\n {2}return _doubled/,
    )
  })

  it('removes the blank while keeping a trailing comment (the try-block guard pattern)', async () => {
    const fixed = await lintAndFix(fixturePath)

    // The fixture has `void _x // comment`, then a blank, then `return`. The blank must go
    // and the trailing comment must stay on the previous statement's line.
    expect(fixed).toMatch(/void _x \/\/ getter will throw if disposed\n {4}return false/)
  })

  it('adds the required blank AFTER a trailing comment, not splitting the comment off', async () => {
    const fixed = await lintAndFix(fixturePath)

    expect(fixed).toMatch(
      /const _tripled = _x \* 3 \/\/ scaled up\n\n {2}return _doubled \+ _tripled/,
    )
  })

  it('adds the required blank ABOVE a standalone comment, keeping it with the return', async () => {
    const fixed = await lintAndFix(fixturePath)

    // A comment on its own line documents the return below it, so the blank goes above it
    expect(fixed).toMatch(
      /const _quintupled = _x \* 5\n\n {2}\/\/ explains the return\n {2}return/,
    )
  })

  it('reaches a fixed point (a second fix pass changes nothing)', async () => {
    const fixed = await lintAndFix(fixturePath)
    const settledPath = 'test/fixtures/compact-return-settled.ts'
    writeFileSync(settledPath, fixed)

    try {
      const refixed = await lintAndFix(settledPath)

      expect(refixed).toBe(fixed)
    } finally {
      rmSync(settledPath, { force: true })
    }
  })
})

describe('--fix with the whole preset', () => {
  it('keeps what a filter with a side effect, a timer and three kinds of match do', async () => {
    const fixturePath = 'test/fixtures/fix-keeps-behaviour.ts'

    expect(await lintAndFix(fixturePath, tsOptions)).toBe(readFileSync(fixturePath, 'utf-8'))
  })

  it('wraps a long chain of null checks in one pair of parens, with no stray one', async () => {
    const fixed = await lintAndFix('test/fixtures/fix-wrapped-chain.ts', tsOptions)

    expect(fixed).toBe(readFileSync('test/fixtures/fix-wrapped-chain.fixed.ts', 'utf-8'))
  })
})

describe('maninak/no-nullish-comparison', () => {
  const fixturePath = 'test/fixtures/no-nullish-comparison.ts'
  const fixedPath = 'test/fixtures/no-nullish-comparison.fixed.ts'
  const ruleId = 'maninak/no-nullish-comparison'

  /** The `@case` names of `file` that hold at least one finding of this rule. */
  function listCasesWithFindings(file: string, results: LintResult[]): string[] {
    const { caseHasViolation } = createCaseHelpers(file, ruleId)
    const names = [...readFileSync(file, 'utf-8').matchAll(/@case (\S+)/g)].map(
      (match) => match[1]!,
    )

    return names.filter((name) => caseHasViolation(results, name))
  }

  it('rewrites the fixture to the exact expected output', async () => {
    const fixed = await lintAndFixRule(fixturePath, ruleId, tsOptions)

    expect(fixed).toBe(readFileSync(fixedPath, 'utf-8'))
  })

  it('reaches a fixed point (a second fix pass changes nothing)', async () => {
    const refixed = await lintAndFixRule(fixedPath, ruleId, tsOptions)

    expect(refixed).toBe(readFileSync(fixedPath, 'utf-8'))
  })

  it('leaves both the fixture and its fixed form typechecking', () => {
    const program = typescript.createProgram([fixturePath, fixedPath], {
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      types: [],
      target: typescript.ScriptTarget.ES2022,
      module: typescript.ModuleKind.ESNext,
      moduleResolution: typescript.ModuleResolutionKind.Bundler,
    })
    const errors = typescript
      .getPreEmitDiagnostics(program)
      .map((diagnostic) =>
        typescript.flattenDiagnosticMessageText(diagnostic.messageText, '\n'),
      )

    expect(errors).toEqual([])
  })

  it('leaves findings only on what a person must pick, and on no silent case', async () => {
    const results = await lint(fixedPath, tsOptions)

    expect(listCasesWithFindings(fixedPath, results)).toEqual([
      'value-chain-rest-reads-not-boolean',
      'saved-chain-narrows-into-a-value',
      'saved-chain-used-as-value',
      'saved-chain-read-as-value',
      'saved-chain-exported',
      'saved-single-condition',
      'narrowing-positions',
      'strings',
      'string-loose-empty',
      'string-open-template',
      'double-negation',
      'operand-forms',
      'boolean-shadowed',
      'statement-would-join-the-line-above',
      'comment-inside',
    ])
  })

  it('with no types, fixes `!!x` in a chain in JavaScript and only reports it in TypeScript', async () => {
    const code =
      'export const a = !!window.matchMedia && 1 ? 1 : 0\n' +
      'export const b = !!window.matchMedia || 1 ? 1 : 0\n' +
      'export const c = !!window\n' +
      'export const d = !!window ? 1 : 0\n'
    const results = await callAtDir('test/fixtures/no-type-info', async () => {
      const eslint = new ESLint({
        overrideConfigFile: true,
        overrideConfig: await maninak(),
        fix: (message) => message.ruleId?.startsWith('maninak/') === true,
      })

      return {
        js: (await eslint.lintText(code, { filePath: 'file.js' }))[0],
        ts: (await eslint.lintText(code, { filePath: 'file.ts' }))[0],
      }
    })
    const tsFindings = results.ts!.messages.filter(({ ruleId: id }) =>
      id?.startsWith('maninak/'),
    )

    expect(results.js!.output).toBe(
      'export const a = window.matchMedia && 1 ? 1 : 0\n' +
        'export const b = window.matchMedia || 1 ? 1 : 0\n' +
        'export const c = Boolean(window)\n' +
        'export const d = window ? 1 : 0\n',
    )

    expect(results.ts!.output).toBe(code.replace('!!window\n', 'Boolean(window)\n'))
    expect(tsFindings.map(({ line, messageId }) => [line, messageId])).toEqual([
      [1, 'doubleNegationUntyped'],
      [2, 'doubleNegationUntyped'],
      [4, 'redundantCastUntyped'],
    ])
  })

  it('with no types, fixes `!!x` in a JavaScript SFC and only reports it under `lang="ts"`', async () => {
    const script = 'const fn = () => 1\nconst a = !!fn && 1 ? 1 : 0\nconst b = !!fn ? 1 : 0\n'
    const template = '\n<template>\n  <p>{{ a }}{{ b }}</p>\n</template>\n'
    function buildSfc(open: string): string {
      return `${open}\n${script}</script>\n${template}`
    }
    const outputs = await callAtDir('test/fixtures/vue-project', async () => {
      const eslint = new ESLint({
        overrideConfigFile: true,
        overrideConfig: await maninak(),
        fix: (message) => message.ruleId?.startsWith('maninak/') === true,
      })
      async function lintSfc(open: string): Promise<string | undefined> {
        const [result] = await eslint.lintText(buildSfc(open), { filePath: 'Sfc.vue' })
        return result!.output
      }

      return {
        js: await lintSfc('<script setup>'),
        ts: [
          await lintSfc('<script setup lang="ts">'),
          await lintSfc('<script setup lang=ts>'),
          await lintSfc('<script setup generic="T extends Array<string>" lang="ts">'),
        ],
      }
    })

    expect(outputs.js).toBe(
      buildSfc('<script setup>').replace('!!fn &&', 'fn &&').replace('!!fn ?', 'fn ?'),
    )

    expect(outputs.ts).toEqual([undefined, undefined, undefined])
  })

  it('leaves a `!!x` that is the whole test to maninak/no-extra-boolean-cast', async () => {
    const { getCaseArea } = createCaseHelpers(fixturePath, ruleId)
    const results = await lint(fixturePath, tsOptions)
    function listRulesOnCase(name: string): (string | null)[] {
      const { start, end } = getCaseArea(name)

      return results
        .filter(({ line }) => line >= start && line <= end)
        .map((finding) => finding.ruleId)
    }

    expect(listRulesOnCase('double-negation-owned-by-another-rule')).toEqual([
      'maninak/no-extra-boolean-cast',
    ])
    // `if (api.run)` and `job ? 2 : 0` fail with TS2774 and TS2801, so the casts stay
    expect(listRulesOnCase('whole-test-function')).toEqual([])
  })

  it('offers a string both suggestions, or `typeof` alone where truthiness has no safe form', async () => {
    const findings = await lintSuggestionLines(fixturePath, ruleId, tsOptions)
    const { start, end } = createCaseHelpers(fixturePath, ruleId).getCaseArea('strings')
    const outputs = findings
      .filter(({ line }) => line >= start && line <= end)
      .map((finding) => finding.outputs)

    expect(outputs).toEqual([
      [
        'export const _stringTest = name ? name.length : 0',
        "export const _stringTest = typeof name !== 'string' ? 0 : name.length",
      ],
      [
        'export const _brandTest = rid ? rid.length : 0',
        "export const _brandTest = typeof rid === 'string' ? rid.length : 0",
      ],
      ["export const _stringSaved = typeof name === 'string'"],
      ["export const _stringReads = { kept: typeof name === 'string' && name.length }"],
    ])
  })

  it('`strings: off` stops the string reports and keeps the exact empty-string fix', async () => {
    const config = await maninak(tsOptions, {
      files: ['**/*.ts', '**/*.vue'],
      rules: { [ruleId]: ['warn', { strings: 'off' }] },
    })
    const eslint = new ESLint({
      overrideConfigFile: true,
      overrideConfig: config,
      fix: (message) => message.ruleId === ruleId,
    })
    const [result] = await eslint.lintFiles([fixturePath])
    const reported = (result?.messages ?? []).filter((message) => message.ruleId === ruleId)
    const { start, end } = createCaseHelpers(fixturePath, ruleId).getCaseArea('strings')

    expect(reported.filter(({ line }) => line >= start && line <= end)).toEqual([])
    expect(result?.output).toContain('export const _empty = name ? name.length : 0')
  })

  /** Lints the fixture's `index.ts` from inside `fixtureDir`. */
  async function lintInsideFixture(fixtureDir: string): Promise<LintResult[]> {
    return await callAtDir(fixtureDir, async () => {
      const config = await maninak()
      const eslint = new ESLint({ overrideConfigFile: true, overrideConfig: config })
      const [result] = await eslint.lintFiles(['index.ts'])

      return (result?.messages ?? []).map((message) => ({
        ruleId: message.ruleId,
        severity: message.severity,
        line: message.line,
        message: message.message,
      }))
    })
  }

  it.each([
    { fixtureDir: 'test/fixtures/no-type-info', why: 'type-aware linting is off' },
    { fixtureDir: 'test/fixtures/no-strict-null-checks', why: '"strictNullChecks" is off' },
    { fixtureDir: 'test/fixtures/strict-false', why: '"strictNullChecks" is off' },
  ])('skips comparisons and says so once in $fixtureDir', async ({ fixtureDir, why }) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      const results = await lintInsideFixture(fixtureDir)
      const warnings = warn.mock.calls.filter(([text]) => String(text).includes(ruleId))

      expect(warnings).toHaveLength(1)
      expect(warnings[0]?.[0]).toContain(why)
      expect(listCasesWithFindings(`${fixtureDir}/index.ts`, results)).toEqual([
        'double-negation-still-runs',
      ])
    } finally {
      warn.mockRestore()
    }
  })

  it('reads a tsconfig with no `strict` key as strict on TypeScript 6', async () => {
    const fixtureDir = 'test/fixtures/no-strict-key'
    const results = await lintInsideFixture(fixtureDir)

    expect(listCasesWithFindings(`${fixtureDir}/index.ts`, results)).toContain(
      'comparison-reported',
    )
  })

  it('lets a consumer silence that warning only by turning the rule off for every file', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      function readWarnings(): unknown[] {
        return warn.mock.calls.filter(([text]) => String(text).includes(ruleId))
      }

      await callAtDir(
        'test/fixtures/no-type-info',
        async () => await maninak({}, { rules: { [ruleId]: 'off' } }),
      )

      expect(readWarnings()).toEqual([])

      await callAtDir(
        'test/fixtures/no-type-info',
        async () => await maninak({}, { files: ['**/*.test.ts'], rules: { [ruleId]: 'off' } }),
      )

      expect(readWarnings()).toHaveLength(1)
    } finally {
      warn.mockRestore()
    }
  })

  it('counts a `<script setup>` template reference as not a condition', async () => {
    const fixed = await callAtDir(
      'test/fixtures/vue-type-aware',
      async () => await lintAndFixRule('NullishSaved.vue', ruleId),
    )

    expect(fixed).toContain('const isShown = Boolean(rec && rec.active)')
    expect(fixed).toContain('const isLinked = rec !== undefined && rec.active')
    expect(fixed).toContain('const isCounted = rec && rec.active')
    expect(fixed).toContain('{{ rec === undefined }}')
  })
})

describe('vue version-gated rules fire on the right constructs', () => {
  async function lintVueFile(file: string): Promise<Awaited<ReturnType<typeof lint>>> {
    return await callAtDir('test/fixtures/vue-project', async () => await lint(file))
  }

  it('vue/prefer-use-template-ref flags a ref() bound to a template ref (Vue 3.5+ API)', async () => {
    const results = await lintVueFile('TemplateRef.vue')

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'vue/prefer-use-template-ref' }),
    )
  })

  it('vue/html-self-closing flags an unclosed void element', async () => {
    const results = await lintVueFile('SelfClosing.vue')

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'vue/html-self-closing' }),
    )
  })
})

describe('prettier-vue rules fire on .vue files', () => {
  it('prettier-vue/prettier flags formatting issues', async () => {
    const results = await callAtDir(
      'test/fixtures/vue-project',
      async () => await lint('Component.vue'),
    )

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'prettier-vue/prettier' }),
    )
  })

  it('--fix applies the prettier diff instead of crashing on ESLint 10', async () => {
    const fixed = await callAtDir(
      'test/fixtures/vue-project',
      async () => await lintAndFix('Component.vue'),
    )

    expect(fixed).toContain('<div>{{ props.title }}</div>')
  })

  // Nuxt projects usually declare `nuxt` alone and get `vue` through it
  it('prettier-vue/prettier also fires for a Nuxt project that does not declare vue', async () => {
    const results = await callAtDir(
      'test/fixtures/nuxt-only',
      async () => await lint('Page.vue'),
    )

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'prettier-vue/prettier' }),
    )
  })

  // Nuxt's general blocks come after the preset's own and restate ESLint's recommended rules
  it("keeps the preset's rules in a Nuxt project", async () => {
    const results = await callAtDir(
      'test/fixtures/nuxt-only',
      async () => await lint('PresetRules.vue'),
    )

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'ts/no-explicit-any', severity: 1 }),
    )
    // The preset replaces this rule, whose fix to `!!x` fails typecheck on a function
    expect(results.filter((finding) => finding.ruleId === 'no-extra-boolean-cast')).toEqual([])
  })

  it("keeps Nuxt's rule on file types the user's override does not cover", async () => {
    const results = await callAtDir(
      'test/fixtures/nuxt-only',
      async () =>
        await lint('constant-condition.ts', {
          vue: { overrides: { 'no-constant-condition': 'warn' } },
        }),
    )

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'no-constant-condition', severity: 2 }),
    )
  })

  it("keeps the user's override over Nuxt on the file type it covers", async () => {
    const results = await callAtDir(
      'test/fixtures/nuxt-only',
      async () =>
        await lint('ConstantCondition.vue', {
          vue: { overrides: { 'no-constant-condition': 'off' } },
        }),
    )

    expect(results.filter((finding) => finding.ruleId === 'no-constant-condition')).toEqual([])
  })
})

describe('tailwind rules find the project entry point for themselves', () => {
  /*
   * Given no entry point the plugin silently falls back to Tailwind's stock theme, enforcing a
   * class order the project never configured. The fixture carries Tailwind through `@nuxt/ui`
   * with no `tailwindcss` of its own, so the carrier detection is exercised too.
   */
  const fixtureDir = 'test/fixtures/tailwind-project'
  const orderRule = 'better-tailwindcss/enforce-consistent-class-order'

  /*
   * A hand-built pnpm layout, with the carrier symlinked into the consumer's node_modules from
   * a store directory holding the only copy of Tailwind, so the consumer's root resolves none.
   */
  function createCarrierLayout(root: string): { carrier: string; tailwind: string } {
    const store = path.join(root, 'node_modules/.pnpm/@nuxt+ui@4.9.0/node_modules')
    const carrier = path.join(store, '@nuxt/ui')
    const tailwind = path.join(store, 'tailwindcss')

    mkdirSync(carrier, { recursive: true })
    mkdirSync(tailwind, { recursive: true })
    mkdirSync(path.join(root, 'node_modules/@nuxt'), { recursive: true })
    writeFileSync(
      path.join(carrier, 'package.json'),
      JSON.stringify({ name: '@nuxt/ui', version: '4.9.0' }),
    )
    writeFileSync(
      path.join(tailwind, 'package.json'),
      JSON.stringify({ name: 'tailwindcss', version: '4.1.0' }),
    )
    writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ dependencies: { '@nuxt/ui': '^4.9.0' }, name: 'carrier-consumer' }),
    )
    symlinkSync(carrier, path.join(root, 'node_modules/@nuxt/ui'))

    return { carrier, tailwind }
  }

  it('comes on by itself, with no entry point given and nothing said', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      const severity = await callAtDir(
        fixtureDir,
        async () => await resolveRule('Component.vue', orderRule),
      )

      expect(severity?.[0]).toBe('warn')
      expect(warn.mock.calls.filter(([text]) => String(text).includes('Tailwind'))).toEqual([])
    } finally {
      warn.mockRestore()
    }
  })

  it('points the plugin at the entry point it found, not at the stock theme', async () => {
    const results = await callAtDir(fixtureDir, async () => await lint('Component.vue'))

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: orderRule, line: 6, severity: 1 }),
    )
  })

  it('fires on a .vue class attribute once the entry point is given', async () => {
    const results = await callAtDir(
      fixtureDir,
      async () => await lint('Component.vue', { tailwind: { entryPoint: './main.css' } }),
    )

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: orderRule, line: 6, severity: 1 }),
    )
  })

  it('autofixes the class order in a .vue template', async () => {
    const fixed = await callAtDir(
      fixtureDir,
      async () =>
        await lintAndFix('Component.vue', { tailwind: { entryPoint: './main.css' } }),
    )

    expect(fixed).toContain('class="mt-2 p-4"')
  })

  it('stays off files that hold no class strings, rather than every file linted', async () => {
    const severities = await callAtDir(fixtureDir, async () => {
      const options = { tailwind: { entryPoint: './main.css' } }

      return await Promise.all(
        ['data.json', 'Cargo.toml', 'ci.yaml'].map(
          async (file) => await resolveRule(file, orderRule, options),
        ),
      )
    })

    expect(severities).toEqual([undefined, undefined, undefined])
  })

  it('throws on an entry point that does not exist, rather than linting the stock theme', async () =>
    await callAtDir(fixtureDir, async () => {
      const build = maninak({ tailwind: { entryPoint: './nope.css' } })

      await expect(build).rejects.toThrow(/does not exist/)
    }))

  it('finds the nearest installed tailwindcss by walking up from the given directory', () => {
    const found = findTailwindInstall(path.resolve(fixtureDir))

    expect(found).toBe(path.resolve('node_modules/tailwindcss'))
  })

  /*
   * A path with no real ancestor but the filesystem root, so the walk is guaranteed to end
   * empty-handed wherever the repo is checked out.
   */
  it('reports no install when nothing up the tree has one', () => {
    const found = findTailwindInstall('/no-such-root-9e3f/deep/dir')

    expect(found).toBeUndefined()
  })

  it('says nothing when the workspace has no tailwind at all', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      await callAtDir(
        'test/fixtures/vue-project',
        async () => await resolveRule('Component.vue', orderRule),
      )

      expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('entryPoint'))
    } finally {
      warn.mockRestore()
    }
  })

  /*
   * Two apps in one repo, each with its own theme. Picking either would lint the other against
   * a class order it never configured, so ambiguity stays the consumer's call.
   */
  it('stays off and names the candidates when several files could be the theme', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      const severity = await callAtDir(
        'test/fixtures/tailwind-ambiguous',
        async () => await resolveRule('Component.vue', orderRule),
      )

      expect(severity).toBeUndefined()
      const [message] = warn.mock.calls[0] as [string]

      expect(message).toContain('ambiguous')
      expect(message).toContain(path.join('apps', 'admin', 'assets', 'main.css'))
      expect(message).toContain(path.join('apps', 'web', 'assets', 'main.css'))
    } finally {
      warn.mockRestore()
    }
  })

  it('stays off and says so when nothing in the project defines a theme', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      const severity = await callAtDir(
        'test/fixtures/tailwind-no-theme',
        async () => await resolveRule('Component.vue', orderRule),
      )

      expect(severity).toBeUndefined()
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('nothing defining'))
    } finally {
      warn.mockRestore()
    }
  })

  /*
   * `commented.css` in that fixture carries `@import "tailwindcss"` inside a comment. Matching
   * it would hand the plugin a file that imports nothing, and every rule would then run
   * against the stock theme, which is the exact failure detection exists to avoid.
   */
  it('does not read a commented-out import as the entry point', async () => {
    const { theme, entryPoints } = await callAtDir(
      'test/fixtures/tailwind-no-theme',
      async () => await Promise.resolve(detectTailwindTheme(4)),
    )

    expect(entryPoints).toEqual([])
    expect(theme).toBeUndefined()
  })

  it('prefers the v4 entry point over a leftover v3 config, and the reverse on v3', async () => {
    const [onV4, onV3] = await callAtDir(
      'test/fixtures/tailwind-both-forms',
      async () => await Promise.resolve([detectTailwindTheme(4), detectTailwindTheme(3)]),
    )

    expect(onV4.theme).toEqual({ entryPoint: expect.stringContaining('main.css') as string })
    expect(onV3.theme).toEqual({
      tailwindConfig: expect.stringContaining('tailwind.config.js') as string,
    })
  })

  it('hands the plugin a cwd it can resolve tailwindcss from', async () => {
    const settings = await callAtDir(fixtureDir, async () => {
      const configs = await maninak()
      return configs.find((config) => config.name === 'maninak/tailwindcss')?.settings
    })

    const { cwd } = (settings as { 'better-tailwindcss': { cwd: string } })[
      'better-tailwindcss'
    ]

    expect(findTailwindInstall(cwd)).toBeDefined()
  })

  /*
   * Tailwind resolves a v4 entry point's `@import "tailwindcss"` relative to the file itself,
   * which a carried-in copy does not satisfy, and the plugin then throws from inside
   * `enhanced-resolve` part way through the lint. Detection has to catch it up front.
   */
  it('warns instead of dying when the entry point cannot resolve tailwindcss', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'maninak-unresolvable-'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      createCarrierLayout(root)
      mkdirSync(path.join(root, 'assets'), { recursive: true })
      writeFileSync(path.join(root, 'assets/main.css'), '@import "tailwindcss";\n')

      const configs = await callAtDir(root, async () => await maninak())

      expect(configs.find((config) => config.name === 'maninak/tailwindcss')).toBeUndefined()
      const [message] = warn.mock.calls[0] as [string]

      expect(message).toContain('devDependencies')
      expect(message).toContain(path.join('assets', 'main.css'))
    } finally {
      warn.mockRestore()
      rmSync(root, { force: true, recursive: true })
    }
  })

  /*
   * A dependency declared by a sub-package is installed into THAT package's node_modules, so
   * a monorepo linted from its root resolves nothing from the cwd.
   */
  it('finds a tailwindcss installed only in a workspace sub-package', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'maninak-workspace-'))

    try {
      const web = path.join(root, 'apps/web')
      mkdirSync(path.join(web, 'node_modules/tailwindcss'), { recursive: true })
      writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'root' }))
      writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "packages:\n  - 'apps/*'\n")
      writeFileSync(
        path.join(web, 'package.json'),
        JSON.stringify({ dependencies: { tailwindcss: '^4.1.0' }, name: 'web' }),
      )
      writeFileSync(
        path.join(web, 'node_modules/tailwindcss/package.json'),
        JSON.stringify({ name: 'tailwindcss', version: '4.1.0' }),
      )

      const install = await callAtDir(
        root,
        async () => await Promise.resolve(resolveTailwindInstall()),
      )

      // Nothing resolves from the root itself, only from the sub-package that declared it
      expect(findTailwindInstall(root)).toBeUndefined()
      expect(install?.resolveFrom).toBe(web)
      expect(install?.dir).toBe(path.join(web, 'node_modules/tailwindcss'))
    } finally {
      rmSync(root, { force: true, recursive: true })
    }
  })

  it('finds a tailwindcss that only a dependency installed, via the carrier', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'maninak-pnpm-'))

    try {
      const { carrier, tailwind } = createCarrierLayout(root)

      const install = await callAtDir(
        root,
        async () => await Promise.resolve(resolveTailwindInstall()),
      )

      // The consumer's own root resolves nothing, only the carrier's real directory does
      expect(findTailwindInstall(root)).toBeUndefined()
      expect(install?.dir).toBe(tailwind)
      expect(install?.resolveFrom).toBe(realpathSync(carrier))
      expect(install?.major).toBe(4)
    } finally {
      rmSync(root, { force: true, recursive: true })
    }
  })
})

describe('css files are linted, which nothing in this preset did before', () => {
  // These rules catch real defects, so they are on wherever a project has CSS
  const cssFixture = 'test/fixtures/css-project'

  it('reports the defects no other tool in this preset can see', async () => {
    const results = await callAtDir(cssFixture, async () => await lint('styles.css'))
    const found = results.map((finding) => finding.ruleId)

    expect(found).toEqual(
      expect.arrayContaining([
        'css/no-duplicate-imports',
        'css/no-empty-blocks',
        'css/no-invalid-properties',
        'css/no-duplicate-keyframe-selectors',
        'css/no-invalid-named-grid-areas',
      ]),
    )
  })

  /*
   * A flat-config block with no `files` key claims every linted file, and core JS rules throw
   * while loading on CSS, whose `SourceCode` has no `getAllComments`.
   * `no-irregular-whitespace` alone takes down the whole lint.
   */
  it('keeps the javascript rules off css, which used to crash the lint', async () => {
    const [core, prettier] = await callAtDir(cssFixture, async () => [
      await resolveRule('styles.css', 'no-irregular-whitespace'),
      await resolveRule('styles.css', 'prettier/prettier'),
    ])

    expect(core).toBeUndefined()
    expect(prettier).toBeUndefined()
  })

  /*
   * These rules are on by default, so an unfamiliar stylesheet must not cost the consumer
   * their lint. A CSS file run through PostCSS plugins is ordinary in a real project, and in
   * strict mode its `@custom-media` alone is a fatal parse error that reports nothing else.
   */
  it('keeps linting a stylesheet whose syntax it does not fully know', async () => {
    const results = await callAtDir(
      'test/fixtures/css-postcss',
      async () => await lint('custom-media.css'),
    )

    expect(results.filter((finding) => !finding.ruleId)).toEqual([])
    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'css/no-invalid-properties' }),
    )
  })

  it('stays out of the way entirely when asked', async () => {
    const severity = await callAtDir(
      cssFixture,
      async () => await resolveRule('styles.css', 'css/no-empty-blocks', { css: false }),
    )

    expect(severity).toBeUndefined()
  })

  it('loads nothing for a project that has no css at all', async () => {
    const configs = await callAtDir('test/fixtures/css-none', async () => await maninak())

    expect(configs.find((config) => config.name === 'maninak/css')).toBeUndefined()
  })

  it('holds use-baseline to widely available features by default', async () => {
    const results = await callAtDir(cssFixture, async () => await lint('styles.css'))

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'css/use-baseline', line: 18 }),
    )
  })

  it('lets an app targeting current browsers ask for the newer baseline', async () => {
    const results = await callAtDir(
      cssFixture,
      async () => await lint('styles.css', { css: { available: 'newly' } }),
    )

    expect(results.filter((finding) => finding.ruleId === 'css/use-baseline')).toEqual([])
  })

  // A disable comment for a `vue-scoped-css` rule is an error in any file lacking that plugin
  it('leaves a .vue style block to vue-scoped-css', async () => {
    const results = await callAtDir(
      'test/fixtures/vue-project',
      async () => await lint('ScopedStyle.vue', { css: true }),
    )

    expect(results.filter((finding) => finding.message.includes('was not found'))).toEqual([])
    expect(results.filter((finding) => finding.ruleId?.startsWith('css/'))).toEqual([])
  })
})

describe('css linting understands tailwind, whose at-rules are not css', () => {
  /*
   * The stock parser rejects Tailwind's at-rules, so a v4 entry point dies on
   * `@custom-variant dark (&:where(.dark, .dark *))` at parse time and reports nothing else.
   * The dialect is read from the stylesheet, since a repo can have the syntax without a
   * loadable package.
   */
  const fixture = 'test/fixtures/css-tailwind'

  /*
   * A project outside any node_modules tree, declaring nothing and resolving nothing, whose
   * stylesheet is nonetheless unmistakably Tailwind v4.
   */
  it('reads the dialect off the stylesheets, not off what is installed', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'maninak-dialect-'))

    try {
      writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'no-deps' }))
      writeFileSync(path.join(root, 'main.css'), '@import "tailwindcss";\n')

      const dialect = await callAtDir(
        root,
        async () => await Promise.resolve(detectTailwindCssDialect()),
      )

      expect(dialect).toBe('tailwind4')
    } finally {
      rmSync(root, { force: true, recursive: true })
    }
  })

  it('leaves plain css on the stock grammar', async () => {
    const dialect = await callAtDir(
      'test/fixtures/css-project',
      async () => await Promise.resolve(detectTailwindCssDialect()),
    )

    expect(dialect).toBeUndefined()
  })

  it('lints a v4 entry point instead of dying on it', async () => {
    const results = await callAtDir(
      fixture,
      async () => await lint('main.css', { tailwind: false }),
    )

    expect(results.filter((finding) => !finding.ruleId)).toEqual([])
    expect(results).toContainEqual(expect.objectContaining({ ruleId: 'css/no-important' }))
  })

  /*
   * `tailwind-csstree` parses `@utility` but carries no descriptor table for its body, so
   * `no-invalid-at-rules` calls every declaration inside one an unknown descriptor. That is
   * the rule being wrong about every custom utility a project defines.
   */
  it('does not call a custom utility invalid', async () => {
    const results = await callAtDir(
      fixture,
      async () => await lint('main.css', { tailwind: false }),
    )

    expect(results.filter((finding) => finding.ruleId === 'css/no-invalid-at-rules')).toEqual(
      [],
    )
  })

  it('keeps that rule on for a project that writes plain css', async () => {
    const severity = await callAtDir(
      'test/fixtures/css-project',
      async () => await resolveRule('styles.css', 'css/no-invalid-at-rules'),
    )

    expect(severity?.[0]).toBe('warn')
  })
})

describe('vue/no-ref-as-operand leaves a member of the ref type alone', () => {
  const dir = 'test/fixtures/vue-type-aware'
  const file = 'RefMember.vue'
  const options = { typescript: { tsconfigPath: './tsconfig.json' } }

  /** The lines `rule` reports in the fixture, with `extra` blocks appended to the preset. */
  async function listReportedLines(
    rule: string,
    ...extra: Linter.Config[]
  ): Promise<number[]> {
    return await callAtDir(dir, async () => {
      const eslint = new ESLint({
        overrideConfigFile: true,
        overrideConfig: [...(await maninak(options)), ...extra],
      })
      const [result] = await eslint.lintFiles([file])

      return (result?.messages ?? [])
        .filter((message) => message.ruleId === rule)
        .map((message) => message.line)
    })
  }

  // The first type-aware lint of an SFC builds its TypeScript program, past the 20s default
  it('reports a ref tested through its type, and not a method that type declares', async () => {
    expect(await listReportedLines('vue/no-ref-as-operand')).toEqual([15, 16])
  }, 60_000)

  /**
   * The `eslint-plugin-vue` that antfu loads, which a user's own import resolves to as well.
   */
  async function importAntfuVuePlugin(): Promise<ESLint.Plugin> {
    const antfuDir = path.dirname(
      createRequire(import.meta.url).resolve('@antfu/eslint-config/package.json'),
    )
    const upstreamPath = createRequire(path.join(antfuDir, 'package.json')).resolve(
      'eslint-plugin-vue',
    )

    return ((await import(upstreamPath)) as { default: ESLint.Plugin }).default
  }

  it('keeps the repair when a block registering vue itself is appended', async () => {
    const vue = await importAntfuVuePlugin()
    const lines = await listReportedLines('vue/no-ref-as-operand', {
      files: ['**/*.vue'],
      plugins: { vue },
      rules: { 'vue/no-ref-as-operand': 'error' },
    })

    expect(lines).toEqual([15, 16])
  })

  it('still needs its repair, because the installed eslint-plugin-vue reports that method', async () => {
    const rule = (await importAntfuVuePlugin()).rules?.['no-ref-as-operand'] as Rule.RuleModule
    const lines = await listReportedLines('vue-upstream/no-ref-as-operand', {
      files: ['**/*.vue'],
      plugins: { 'vue-upstream': { rules: { 'no-ref-as-operand': getUnrepairedRule(rule) } } },
      rules: { 'vue-upstream/no-ref-as-operand': 'error' },
    })

    expect(
      lines,
      'eslint-plugin-vue no longer reports `counter.trigger()` (vuejs/eslint-plugin-vue#3240 ' +
        'is fixed). Delete keepRefTypeMembersFromNoRefAsOperand in src/patch-antfu.ts, this ' +
        'test, and the roadmap line.',
    ).toContain(14)
  })
})

describe('vueTypeAware is inapplicable rather than fatal without Vue', () => {
  /*
   * A repo with no Vue has no `antfu/vue/rules` block to point at a project, which makes the
   * option inapplicable, never a reason to fail the consumer's whole lint.
   */
  it('builds a usable config and says why the option did nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    try {
      const configs = await callAtDir(
        'test/fixtures/multi-ts',
        async () =>
          await maninak({
            vueTypeAware: true,
            typescript: { tsconfigPath: './tsconfig.json' },
          }),
      )

      expect(configs.length).toBeGreaterThan(0)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('vueTypeAware') as string)
    } finally {
      warn.mockRestore()
    }
  })

  /*
   * The default reaches every consumer, most of whom write no Vue at all. Warning them that an
   * option they never set is inapplicable would make the preset noisy for the majority to
   * serve the minority, so only an explicit `vueTypeAware: true` earns that message.
   */
  it('stays silent in a repo with no Vue when nobody set the option', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    try {
      await callAtDir(
        'test/fixtures/multi-ts',
        async () => await maninak({ typescript: { tsconfigPath: './tsconfig.json' } }),
      )

      expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('vueTypeAware'))
    } finally {
      warn.mockRestore()
    }
  })
})

describe('vueTypeAware extends type-aware linting into SFCs', () => {
  /*
   * Without the option, antfu leaves `.vue` out of `filesTypeAware` AND gives the Vue block's
   * inner TS parser no project, so every type-aware rule silently skips SFCs, where a Vue or
   * Nuxt app keeps most of its code.
   */
  const options = { vueTypeAware: true, typescript: { tsconfigPath: './tsconfig.json' } }

  /** Lints `file` in the type-aware fixture, passing `vueTypeAware` only when defined. */
  async function lintTypeAwareFixture(
    file: string,
    vueTypeAware?: boolean,
  ): Promise<Awaited<ReturnType<typeof lint>>> {
    return await callAtDir(
      'test/fixtures/vue-type-aware',
      async () =>
        await lint(file, {
          typescript: options.typescript,
          ...(vueTypeAware === undefined ? {} : { vueTypeAware }),
        }),
    )
  }

  it('reports an any flowing into a typed call inside an SFC', async () => {
    const results = await lintTypeAwareFixture('Unsafe.vue', true)

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'ts/no-unsafe-argument' }),
    )
  })

  it('reaches into SFCs by default, without the option being mentioned at all', async () => {
    // By default a repo already linting type-aware gets its SFCs covered too, with nothing
    // added to its config
    const results = await lintTypeAwareFixture('Unsafe.vue')

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'ts/no-unsafe-argument' }),
    )
  })

  it('reports nothing type-aware in that same SFC when the option is off', async () => {
    // This pairs with the case above, and covers the escape hatch for anyone who wants the
    // lint time back
    const results = await lintTypeAwareFixture('Unsafe.vue', false)
    const typeAware = results.filter((finding) => finding.ruleId?.startsWith('ts/no-unsafe-'))

    expect(typeAware).toEqual([])
  })

  it('reports nothing type-aware on a well-typed SFC', async () => {
    // This guards against false positives. Turning the option on must not start flagging
    // ordinary, correctly-typed component code, or no consumer could ever adopt it.
    const results = await lintTypeAwareFixture('Clean.vue', true)
    const typeAware = results.filter((finding) => finding.ruleId?.startsWith('ts/no-unsafe-'))

    expect(typeAware).toEqual([])
  })

  it('covers the script block but not template expressions', async () => {
    // A known and deliberate limit. vue-eslint-parser hands typescript-eslint the script
    // program, so an unsafe value is caught where it is created and not where the template
    // dereferences it, and a parser change that starts type-checking templates fails here.
    const results = await lintTypeAwareFixture('UnsafeTemplate.vue', true)
    const lines = results
      .filter((finding) => finding.ruleId?.startsWith('ts/no-unsafe-'))
      .map((finding) => finding.line)

    expect(lines).toEqual([4])
  })

  it('fails with one actionable error when asked for and the tsconfig misses SFCs', async () => {
    // Otherwise every SFC reports "was not found by the project service" as a parse error,
    // which in a real app is hundreds of failures that never name the cause
    const build = callAtDir(
      'test/fixtures/vue-type-aware-untracked',
      async () => await maninak(options),
    )

    await expect(build).rejects.toThrow(/does not include any of the 1 \.vue files/)
  })

  /*
   * The same tsconfig, with nobody having asked for SFC coverage. Failing here would break the
   * lint of every Vue repo whose tsconfig happens not to include SFCs, over a default they
   * never chose, so this one degrades and explains itself instead.
   */
  it('warns and lints on when the tsconfig misses SFCs and nobody asked', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      const configs = await callAtDir(
        'test/fixtures/vue-type-aware-untracked',
        async () => await maninak({ typescript: options.typescript }),
      )

      expect(configs.length).toBeGreaterThan(0)
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('does not include any of the 1 .vue files'),
      )
    } finally {
      warn.mockRestore()
    }
  })

  it('leaves .ts behaviour unchanged whether the option is on or off', async () => {
    const withOption = await lintTypeAwareFixture('unsafe.ts', true)
    const withoutOption = await lintTypeAwareFixture('unsafe.ts', false)
    function unsafeOf(results: Awaited<ReturnType<typeof lint>>): string[] {
      return results
        .filter((finding) => finding.ruleId?.startsWith('ts/no-unsafe-'))
        .map((finding) => `${finding.ruleId}:${finding.line}`)
        .sort()
    }

    expect(unsafeOf(withOption)).toEqual(unsafeOf(withoutOption))
    expect(unsafeOf(withOption).length).toBeGreaterThan(0)
  })
})

describe('vueTypeAware judges every resolved tsconfig, not just the first', () => {
  /*
   * A consumer splitting source and SFCs across two tsconfigs hands BOTH to the parser via
   * the legacy project mode, so SFC coverage in either one is enough.
   */
  it('stays silent when a later tsconfig is the one covering .vue', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      await callAtDir(
        'test/fixtures/vue-split-tsconfig',
        async () =>
          await maninak({
            vueTypeAware: true,
            typescript: { tsconfigPath: ['./tsconfig.json', './tsconfig.vue.json'] },
          }),
      )
    } finally {
      warn.mockRestore()
    }

    expect(warn.mock.calls.flat().join(' ')).not.toContain('.vue files')
  })

  it('still reports when NO tsconfig covers .vue, so the check has not been defanged', async () => {
    const building = callAtDir(
      'test/fixtures/vue-split-tsconfig',
      async () =>
        await maninak({
          vueTypeAware: true,
          typescript: { tsconfigPath: ['./tsconfig.json'] },
        }),
    )

    await expect(building).rejects.toThrow(/does not include any of the \d+ \.vue files/)
  })
})

describe('a Vue minor past 9 still counts as newer, not older', () => {
  /*
   * A `major.minor` float reads `3.10` as `3.1`, OLDER than 3.5, which would silently drop
   * every 3.5-gated rule the day Vue ships 3.10.
   */
  it('vue/prefer-use-template-ref stays on for a consumer declaring vue ^3.10.0', async () => {
    const results = await callAtDir(
      'test/fixtures/vue-310',
      async () => await lint('TemplateRef.vue'),
    )

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'vue/prefer-use-template-ref' }),
    )
  })
})

describe('brace style survives the prettier block that would silently disable it', () => {
  /*
   * eslint-config-prettier zeroes `curly`, and the preset spreads that set into a LATER block
   * applying to every file, so these assert the rule reaches a real lint.
   */
  // `antfu/if-newline` would split the same `if` onto two lines and prettier join it back
  it('--fix braces a single-statement if in TypeScript without looping', async () => {
    const fixed = await lintAndFix('test/fixtures/curly.ts')

    expect(fixed).toContain('  if (value > 0) {\n    return 1\n  }\n')
  })

  it('curly fires inside an SFC too, where the prettier-vue block also spreads that set', async () => {
    const results = await callAtDir(
      'test/fixtures/vue-project',
      async () => await lint('Curly.vue'),
    )

    expect(results).toContainEqual(expect.objectContaining({ ruleId: 'curly' }))
  })
})

describe('unicorn rules reach .vue files', () => {
  /*
   * antfu scopes its unicorn block to a JS/TS glob, so the preset mirrors that block onto
   * `.vue`, and this asserts the rules actually run there.
   */
  it('unicorn/error-message fires on a message-less Error thrown inside an SFC', async () => {
    const results = await callAtDir(
      'test/fixtures/vue-project',
      async () => await lint('UnicornRules.vue'),
    )

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'unicorn/error-message' }),
    )
  })

  it("warns where --fix corrects the finding, as antfu's errors do on scripts", async () => {
    const results = await callAtDir(
      'test/fixtures/vue-project',
      async () => await lint('FixableErrors.vue'),
    )

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'unicorn/throw-new-error', severity: 1 }),
    )
  })

  it('keeps prettier-vue winning over the mirrored block for formatting rules', async () => {
    // antfu sets `unicorn/number-literal-case` to error and `maninak/prettier-vue` turns it
    // off for SFCs, so a mirror appended at the end would resurrect it against prettier
    const severity = await callAtDir(
      'test/fixtures/vue-project',
      async () => await resolveRule('Component.vue', 'unicorn/number-literal-case'),
    )

    expect(severity?.[0]).toBe('off')
  })
})

describe('a Nuxt consumer gets a usable config despite duplicate plugin registrations', () => {
  /*
   * antfu and @nuxt/eslint-config both register `ts` and `vue`. When their transitive plugin
   * copies fail to dedupe, flat config throws `Cannot redefine plugin` on the first file
   * linted, killing lint entirely for every Nuxt consumer.
   */
  it('resolves a config for a Nuxt sub-package file without throwing', async () => {
    const severity = await callAtDir(
      'test/fixtures/monorepo-vue',
      async () => await resolveRule('packages/web/Component.vue', 'vue/no-dupe-keys'),
    )

    expect(severity).toBeDefined()
  })

  it("keeps Nuxt's own rules, so the blocks are not dropped wholesale", async () => {
    const severity = await callAtDir(
      'test/fixtures/monorepo-vue',
      async () => await resolveRule('packages/web/Component.vue', 'nuxt/prefer-import-meta'),
    )

    expect(severity).toBeDefined()
    expect(severity![0]).not.toBe('off')
  })
})

describe('a framework file is left alone where that framework is off', () => {
  // Without the framework's parser, any block matching the file makes it a parse error
  it.each([
    ['stray.svelte', {}],
    ['stray.svelte', { sortImports: {} }],
    ['stray.vue', {}],
    ['stray.vue', { sortImports: {} }],
  ] as const)('%s with %o produces no parsing error', async (file, options) => {
    const results = await lint(`test/fixtures/${file}`, options)

    expect(results.filter((result) => result.message.includes('Parsing error'))).toEqual([])
  })

  it.each([
    ['passing `vue: false`', { vue: false }],
    ['passing `vue: undefined`', { vue: undefined }],
  ] as const)('a Vue project %s loads its config', async (_, options) => {
    const results = await callAtDir(
      'test/fixtures/vue-project',
      async () => await lint('Component.vue', options),
    )

    const failures = results.filter(
      (result) => !result.ruleId && !result.message.startsWith('File ignored'),
    )

    expect(failures).toEqual([])
  })

  it('a Nuxt project passing `vue: false` gets no Vue rules', async () => {
    const severity = await callAtDir(
      'test/fixtures/nuxt-only',
      async () =>
        await resolveRule('Page.vue', 'vue/multi-word-component-names', { vue: false }),
    )

    expect(severity).toBeUndefined()
  })
})

describe('TOML files lint without prettier parse failures', () => {
  /*
   * Prettier has no TOML parser and falls back to a JS parse, where section headers parse as
   * array literals and hyphenated bare keys (`default-features = false`) error as invalid
   * assignments, so the prettier block must exclude TOML.
   */
  it('a Cargo-style manifest with hyphenated keys produces no parsing errors', async () => {
    const results = await lint('test/fixtures/manifest.toml')

    const parseFailures = results.filter((result) => result.message.includes('Parsing error'))
    const prettierFindings = results.filter((result) => result.ruleId === 'prettier/prettier')

    expect(parseFailures).toEqual([])
    expect(prettierFindings).toEqual([])
  })

  /*
   * `spaced-comment` reads a TOML `#` comment as an unbalanced JS block comment and demands a
   * space before its terminator.
   */
  it('does not report JS comment rules on a TOML `#` comment', async () => {
    const results = await lint('test/fixtures/manifest.toml')
    const jsCommentRules = results.filter((result) =>
      ['spaced-comment', 'maninak/jsdoc-max-len', 'maninak/jsdoc-oneline'].includes(
        result.ruleId ?? '',
      ),
    )

    expect(jsCommentRules).toEqual([])
  })

  it('still enforces spaced-comment on TypeScript, so the scoping is not a blanket off', async () => {
    const results = await lint('test/fixtures/comment-spacing.ts')

    expect(results).toContainEqual(expect.objectContaining({ ruleId: 'spaced-comment' }))
  })

  it('leaves a source map link, a region marker and a pure annotation as written', async () => {
    const code =
      'const a = /*#__PURE__*/ f()\n//#region r\nconst b = 1\n//#endregion\n//# sourceMappingURL=data:x\n'
    const eslint = new ESLint({
      overrideConfigFile: true,
      overrideConfig: await maninak(),
      fix: true,
    })
    const [result] = await eslint.lintText(code, { filePath: 'bundle.js' })

    expect(result?.output ?? code).toBe(code)
  })
})

describe('maninak/file-header-max-lines', () => {
  const ruleId = 'maninak/file-header-max-lines'
  const long = '// one\n// two\n// three\n// four\n'

  /** The lines holding a finding of the rule on `code`, under a cap of 3. */
  async function listReportedLines(code: string): Promise<number[]> {
    const eslint = new ESLint({
      overrideConfigFile: true,
      overrideConfig: [{ plugins: { maninak: maninakPlugin }, rules: { [ruleId]: 'warn' } }],
    })
    const [result] = await eslint.lintText(code, { filePath: 'file.js' })

    return result!.messages.map((message) => message.line)
  }

  it.each([
    ['a long block at the top', '/*\n * one\n * two\n * three\n * four\n */\n\nlet a\n', [1]],
    ['a long header after imports', `import a from 'a'\n\n${long}\nlet b = a\n`, [3]],
    ['a long header after a directive prologue', `'use client'\n\n${long}\nlet a\n`, [3]],
    ['a long header below a shebang', `#!/usr/bin/env node\n${long}\nlet a\n`, [2]],
    ['a long header below a directive', `// eslint-disable no-var\n${long}\nvar a\n`, [2]],
    ['a long comment-only file', long, [1]],
    ['each run past the cap', `// note\n\n${long}\n${long}\nlet a\n`, [3, 8]],
    ['a long run ending in a directive', `${long}// eslint-disable no-var\n\nvar a\n`, [1]],
    [
      'a run counted without its directive',
      `// one\n// @see x\n// two\n// three\n\nlet a\n`,
      [],
    ],
    ['a ruler, which is no text', '// =====\n// one\n// two\n// =====\n\nlet a\n', []],
    [
      'a long header between a prologue and imports',
      `'use client'\n\n${long}\nimport a from 'a'\n\nlet b = a\n`,
      [3],
    ],
    ['exactly the cap', '// one\n// two\n// three\n\nlet a\n', []],
    [
      'a block whose borders and blank lines put it at the cap',
      '/*\n * one\n *\n * two\n * three\n */\n\nlet a\n',
      [],
    ],
    ['a comment with no blank line below', `${long}let a\n`, []],
    ['a `/*!` banner', '/*!\n * one\n * two\n * three\n * four\n */\n\nlet a\n', []],
    ['a `/**` block', '/**\n * one\n * two\n * three\n * four\n */\n\nlet a\n', []],
    ['a comment inside the code', `let a\n\n${long}\nlet b\n`, []],
    ['a comment trailing an import', `import a from 'a' // one\n\nlet b = a\n`, []],
    [
      'a disabled header',
      `// eslint-disable-next-line ${ruleId} -- why\n${long}\nlet a\n`,
      [],
    ],
  ])('%s', async (_name, code, lines) => {
    expect(await listReportedLines(code)).toEqual(lines)
  })

  it('finds headers under the TypeScript parser, past a call that is no prologue', async () => {
    const results = await lint('test/fixtures/file-header-max-lines.ts')
    const lines = results.filter((result) => result.ruleId === ruleId).map(({ line }) => line)

    expect(lines).toEqual([3])
  })

  it('finds a header at the top of a Vue script', async () => {
    const results = await callAtDir(
      'test/fixtures/vue-project',
      async () => await lint('FileHeader.vue'),
    )
    const lines = results.filter((result) => result.ruleId === ruleId).map(({ line }) => line)

    expect(lines).toEqual([2])
  })

  it('takes the cap from the README recipe, in a repo with JSON and no Vue', async () => {
    const eslint = new ESLint({
      overrideConfigFile: true,
      overrideConfig: await maninak({}, { rules: { [ruleId]: ['warn', { max: 4 }] } }),
    })
    const results = await eslint.lintFiles([
      'test/fixtures/file-header-max-lines.ts',
      'package.json',
    ])
    const [snippet] = await eslint.lintText('```vue\n<template><div /></template>\n```\n', {
      filePath: 'test/fixtures/snippet.md',
    })
    const rules = results.flatMap((result) => result.messages.map((message) => message.ruleId))

    expect(results).toHaveLength(2)
    expect(rules).not.toContain(ruleId)
    expect(snippet!.fatalErrorCount).toBe(0)
  })

  it('skips a snippet in Markdown', async () => {
    const eslint = new ESLint({ overrideConfigFile: true, overrideConfig: await maninak() })
    const [result] = await eslint.lintText(`\`\`\`js\n${long}\nlet a\n\`\`\`\n`, {
      filePath: 'test/fixtures/snippet.md',
    })
    const rules = result!.messages.map((message) => message.ruleId)

    expect(rules).not.toContain(ruleId)
  })
})

describe('ts/ban-ts-comment', () => {
  it('asks for a reason of 10 characters or more', async () => {
    const file = 'test/fixtures/ts-comments.ts'
    const ruleId = 'ts/ban-ts-comment'
    const lines = (await lint(file))
      .filter((result) => result.ruleId === ruleId)
      .map((result) => result.line)

    expect(lines).toEqual([1, 5, 13])
  })
})

describe('disable comments in a Vue template', () => {
  /** The lines reported as unused, linted as `--quiet` does when `ruleFilter` keeps errors. */
  async function listUnusedLines(
    ruleFilter?: (rule: { severity: number }) => boolean,
  ): Promise<number[]> {
    return await callAtDir('test/fixtures/vue-project', async () => {
      const eslint = new ESLint({
        overrideConfigFile: true,
        overrideConfig: await maninak(),
        ...(ruleFilter ? { ruleFilter } : {}),
      })
      const [result] = await eslint.lintFiles(['TemplateDirectives.vue'])

      return (result?.messages ?? [])
        .filter((message) => message.ruleId === 'vue/comment-directive')
        .map((message) => message.line)
    })
  }

  it('reports the unused and the unknown ones only', async () => {
    expect(await listUnusedLines()).toEqual([11, 13])
  })

  it('reports none under --quiet, which skips the rules they may be for', async () => {
    expect(await listUnusedLines(({ severity }) => severity === 2)).toEqual([])
  })

  it('leaves another config in the same process its own reports', async () => {
    const preset = (await maninak({ vue: true })) as Linter.Config[]
    const vuePlugin = preset.find((block) => block.plugins?.['vue'])!.plugins!['vue']!
    const { processor, languageOptions } = preset.find(
      (block) => block.name === 'antfu/vue/rules',
    )!
    const otherConfig: Linter.Config = {
      files: ['**/*.vue'],
      plugins: { vue: vuePlugin },
      languageOptions: languageOptions!,
      processor: processor!,
      rules: { 'vue/comment-directive': ['error', { reportUnusedDisableDirectives: true }] },
    }
    const eslint = new ESLint({ overrideConfigFile: true, overrideConfig: otherConfig })
    const [result] = await eslint.lintText(
      '<template>\n  <!-- eslint-disable-next-line vue/no-v-html -->\n  <p>unused</p>\n</template>\n',
      { filePath: 'test/fixtures/vue-project/Other.vue' },
    )

    expect(result?.messages.map((message) => message.line)).toEqual([2])
  })
})

describe('a plain <script> beside <script setup>', () => {
  it('may sit below the setup block that uses it', async () => {
    const results = await callAtDir(
      'test/fixtures/vue-project',
      async () => await lint('PlainScriptBelow.vue'),
    )
    const lines = results
      .filter((result) => result.ruleId === 'ts/no-use-before-define')
      .map((result) => result.line)

    expect(lines).toEqual([3])
  })

  it('leaves the functions of the setup block checked', async () => {
    const results = await callAtDir(
      'test/fixtures/vue-project',
      async () => await lint('TwoScripts.vue'),
    )

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'ts/no-use-before-define', line: 9 }),
    )

    expect(results).toContainEqual(
      expect.objectContaining({ ruleId: 'unused-imports/no-unused-vars', line: 7 }),
    )
  })
})
