import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { ESLint } from 'eslint'
import semver from 'semver'
import { describe, expect, it } from 'vitest'
import maninak from '../src/index.js'

describe('factory', () => {
  it('user-supplied configs override earlier blocks (a later off actually silences a rule)', async () => {
    async function countDebuggerFindings(
      userConfigs: Parameters<typeof maninak>[1][],
    ): Promise<number> {
      const eslint = new ESLint({
        overrideConfigFile: true,
        overrideConfig: await maninak({}, ...userConfigs),
      })
      const results = await eslint.lintFiles(['test/fixtures/typescript.ts'])

      return results
        .flatMap((result) => result.messages)
        .filter((message) => message.ruleId === 'no-debugger').length
    }

    expect(await countDebuggerFindings([])).toBe(1)
    expect(await countDebuggerFindings([{ rules: { 'no-debugger': 'off' } }])).toBe(0)
  })

  it.each(['node', 'perfectionist', 'test', 'unicorn'] as const)(
    'lints with %s: false',
    async (option) => {
      const eslint = new ESLint({
        overrideConfigFile: true,
        overrideConfig: await maninak({ [option]: false }),
      })
      // A name the test file rules match too
      const [result] = await eslint.lintText('debugger\n', { filePath: 'some.test.js' })

      expect(result?.messages).toContainEqual(
        expect.objectContaining({ ruleId: 'no-debugger' }),
      )
    },
  )

  it('typescript-eslint still refuses TypeScript 7, else the bridge and its warning must go', () => {
    const requireFromAntfu = createRequire(
      createRequire(import.meta.url).resolve('@antfu/eslint-config'),
    )
    const manifest = JSON.parse(
      readFileSync(requireFromAntfu.resolve('@typescript-eslint/parser/package.json'), 'utf8'),
    ) as { peerDependencies: { typescript: string } }

    // Red here means retire the bridge: its feature file and tsup entry, the `typescript6`
    // dep, the `^7` peer range, the README paragraph, the warning's changelog hint, and
    // this test
    expect(semver.satisfies('7.1.0', manifest.peerDependencies.typescript)).toBe(false)
  })
})
