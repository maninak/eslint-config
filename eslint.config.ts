import maninak from './src/index.js'

export default maninak({
  ignores: ['test/fixtures/**'],
  typescript: { tsconfigPath: 'tsconfig.json' },
  // `tailwindcss` is a devDependency only so the tests can RUN the Tailwind rules. This repo
  // writes no Tailwind classes, and detection would otherwise find the test fixtures' entry
  // points and warn about them on every lint.
  tailwind: false,
})
