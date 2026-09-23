import { ESLint } from 'eslint'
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
})
