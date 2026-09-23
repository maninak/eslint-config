import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { globSync } from 'tinyglobby'
import { describe, expect, it } from 'vitest'

/*
 * Guards on what ships: the manifest and the compiled `dist/`, which the behavioural tests
 * importing from `src/` never see.
 */

/*
 * Peer-declaration guards.
 *
 * These lock our `peerDependencies` to what the plugins we bundle actually demand of the
 * consumer, so a plugin bump that widens or raises its own requirement cannot leave ours
 * quietly wrong. A plugin antfu pulls in binds the consumer as surely as one we list, so the
 * floors are read from the whole production dependency tree.
 */
describe('peer declarations match what the bundled plugins demand', () => {
  const own = JSON.parse(readFileSync('package.json', 'utf-8')) as {
    dependencies: Record<string, string>
    peerDependencies: Record<string, string>
    peerDependenciesMeta?: Record<string, { optional?: boolean }>
    engines: { node: string }
  }

  interface Manifest {
    name: string
    version: string
    dependencies?: Record<string, string>
    peerDependencies?: Record<string, string>
    engines?: { node?: string }
  }

  function readManifest(name: string): Manifest {
    return JSON.parse(readFileSync(`node_modules/${name}/package.json`, 'utf-8')) as Manifest
  }

  /*
   * Every package installed to serve our `dependencies`, transitively. Under pnpm a package's
   * own dependencies are linked beside it, in the `node_modules` holding its real path.
   */
  function listProductionManifests(): Manifest[] {
    const seen = new Set<string>()
    const manifests: Manifest[] = []

    function visit(name: string, nodeModules: string): void {
      const dir = realpathSync(path.join(nodeModules, name))
      if (seen.has(dir)) {
        return
      }
      seen.add(dir)
      const manifest = JSON.parse(
        readFileSync(path.join(dir, 'package.json'), 'utf-8'),
      ) as Manifest
      manifests.push(manifest)

      for (const dep of Object.keys(manifest.dependencies ?? {})) {
        visit(dep, dir.slice(0, -name.length))
      }
    }

    for (const dep of Object.keys(own.dependencies)) {
      visit(dep, 'node_modules')
    }

    return manifests
  }

  /*
   * The lowest version a range admits, as one comparable number. Minor and patch are optional
   * because a dependency may spell its range `^9` or `>=10`: reading only full `x.y.z` triples
   * made this guard throw a TypeError on such a range instead of reporting, which is a gate
   * failing as a crash rather than as an answer.
   */
  function readRangeFloor(range: string): number {
    const ranks = [...range.matchAll(/(\d+)(?:\.(\d+))?(?:\.(\d+))?/g)].map(
      (match) => Number(match[1]) * 1e6 + Number(match[2] ?? 0) * 1e3 + Number(match[3] ?? 0),
    )

    expect(ranks.length, `no version found in range "${range}"`).toBeGreaterThan(0)

    return Math.min(...ranks)
  }

  it('asks for the same tailwindcss range the tailwind plugin does', () => {
    const plugin = readManifest('eslint-plugin-better-tailwindcss')

    expect(own.peerDependencies['tailwindcss']).toBe(plugin.peerDependencies?.['tailwindcss'])
  })

  it('asks for an eslint no older than every bundled plugin needs', () => {
    const ourFloor = readRangeFloor(own.peerDependencies['eslint']!)

    for (const { name, version, peerDependencies } of listProductionManifests()) {
      const required = peerDependencies?.['eslint']
      // `*` and friends name no version, so they set no floor
      if (!required || !/\d/.test(required)) {
        continue
      }

      expect(
        ourFloor,
        `our eslint peer floor is below what ${name}@${version} needs (${required})`,
      ).toBeGreaterThanOrEqual(readRangeFloor(required))
    }
  })

  /*
   * `engines.node` is a promise to the consumer's package manager, and it was three majors
   * below what the bundled plugins declare: a Node 18 consumer installed cleanly and then hit
   * an unsupported runtime the first time a dynamic plugin import ran.
   */
  it('claims a node floor no older than every bundled plugin needs', () => {
    const ourFloor = readRangeFloor(own.engines.node)

    for (const { name, version, engines } of listProductionManifests()) {
      const required = engines?.node
      if (!required || !/\d/.test(required)) {
        continue
      }

      expect(
        ourFloor,
        `our engines.node floor is below what ${name}@${version} needs (${required})`,
      ).toBeGreaterThanOrEqual(readRangeFloor(required))
    }
  })
})

/*
 * Lazy-plugin guard.
 *
 * A static import is evaluated the moment the config module loads, so every consumer pays for
 * it whether or not the blocks using it are ever built. These three plugins serve one
 * framework each and cost ~380ms together, and a config load happens once per lint worker
 * (ESLint spawns one per core under `--concurrency`), so loading them eagerly charges a plain
 * TypeScript repo for Vue and Tailwind support it never receives.
 *
 * The invariant: the compiled output may reference them only through a dynamic `import()`,
 * reached inside the branch that actually needs them. This is asserted against the bundle
 * rather than at runtime because a static import has no observable runtime signature beyond
 * timing, whereas here it is exact.
 */
describe('framework-specific plugins are loaded lazily, not at config-module load', () => {
  const LAZY_PLUGINS = [
    'eslint-plugin-vue-scoped-css',
    'eslint-plugin-prettier-vue',
    'eslint-plugin-better-tailwindcss',
  ] as const
  const distFile = 'dist/index.js'

  for (const plugin of LAZY_PLUGINS) {
    it(`${distFile} reaches ${plugin} only through a dynamic import`, () => {
      const source = readFileSync(distFile, 'utf-8')

      expect(source, `${plugin} is missing from ${distFile} entirely`).toContain(
        `import("${plugin}")`,
      )

      expect(source, `${plugin} is statically imported in ${distFile}`).not.toContain(
        `from "${plugin}"`,
      )
    })
  }
})

/*
 * Declaration-chain guard.
 *
 * `tsc --emitDeclarationOnly` treats a `.d.ts` INPUT as already emitted and silently skips it,
 * so writing a types-only module as `src/x.d.ts` leaves `dist/` with declarations importing a
 * `./x.js` that was never written. Consumers then see `any` where an option type should be,
 * and nothing else here notices: lint, tests and the build all stay green.
 */
describe('the published declarations resolve each other', () => {
  const declarations = globSync(['dist/**/*.d.ts'], { absolute: true })

  it('emits declarations at all, so the check below cannot pass vacuously', () => {
    expect(declarations.length).toBeGreaterThan(5)
  })

  for (const declaration of declarations) {
    const shown = path.relative(process.cwd(), declaration)

    it(`${shown} imports only files that exist`, () => {
      const source = readFileSync(declaration, 'utf8')
      const specifiers = [...source.matchAll(/^(?:import|export) .*from '(\.[^']*)'/gm)].map(
        (match) => match[1]!,
      )
      const missing = specifiers.filter((specifier) => {
        const resolved = path.resolve(path.dirname(declaration), specifier)

        return !['.d.ts', '.ts', '.js'].some((extension) =>
          existsSync(resolved.replace(/\.[cm]?js$/, '') + extension),
        )
      })

      expect(missing).toEqual([])
    })
  }
})

/*
 * A CommonJS consumer reaches the ESM build through Node's `require(esm)`. A `require` export
 * condition pointing anywhere else would shadow it, as the old tsup CJS build did: it loaded,
 * then threw on the first call because it received antfu's module namespace, not its factory.
 */
describe('the package loads through require()', () => {
  it('require() by package name yields a factory that builds a config', async () => {
    const required = createRequire(import.meta.url)('@maninak/eslint-config') as {
      default: (options: { tailwind: false }) => Promise<unknown[]>
    }
    const config = await required.default({ tailwind: false })

    expect(config.length).toBeGreaterThan(10)
  })
})

describe('the prettier options are published for the prettier binary', () => {
  it('@maninak/eslint-config/prettier is exported and yields the source options', async () => {
    const published = (await import('@maninak/eslint-config/prettier')) as { default: unknown }
    const source = await import('../src/prettier.js')

    expect(published.default).toEqual(source.default)
  })
})
