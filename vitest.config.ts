import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Fixtures are lint INPUT, not specs. Some are named `*.test.ts` on purpose, to prove the
    // jsdoc test-file exemption, and vitest would otherwise collect them and fail on the
    // missing suite. Spread the defaults back in, since assigning `exclude` replaces them.
    exclude: [...configDefaults.exclude, 'test/fixtures/**'],
    silent: 'passed-only',
    // With `CI=true` typescript-eslint takes a second lint of one file for a `--fix` pass and
    // drops its type information, and several specs lint the same fixture
    env: { TSESTREE_SINGLE_RUN: 'false' },
    // These specs load the full ESLint plugin tree and run real lints against fixtures, which
    // takes several seconds on a worker's first hit, so the 5s default leaves no headroom
    testTimeout: 20_000,
    hookTimeout: 20_000,
  },
})
