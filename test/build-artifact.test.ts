import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import semver from 'semver'
import { globSync } from 'tinyglobby'
import { describe, expect, it } from 'vitest'

/* Guards on the manifest and the compiled `dist/`, which tests importing `src/` never see. */

/*
 * These keep `peerDependencies` within what the bundled plugins demand of the consumer, read
 * from the whole production dependency tree, since a plugin antfu pulls in binds the consumer
 * as surely as a listed one.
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
   * Every package installed to serve `dependencies`, transitively. Under pnpm a package's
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

  it('asks for the same tailwindcss range the tailwind plugin does', () => {
    const plugin = readManifest('eslint-plugin-better-tailwindcss')

    expect(own.peerDependencies['tailwindcss']).toBe(plugin.peerDependencies?.['tailwindcss'])
  })

  it('asks only for eslint versions every bundled plugin accepts', () => {
    const ours = own.peerDependencies['eslint']!

    for (const { name, version, peerDependencies } of listProductionManifests()) {
      const required = peerDependencies?.['eslint']
      if (!required) {
        continue
      }

      expect(
        semver.subset(ours, required),
        `our eslint peer range ${ours} admits versions ${name}@${version} rejects (${required})`,
      ).toBe(true)
    }
  })

  /*
   * `engines.node` is a promise to the consumer's package manager, so a range below the
   * plugins' lets a consumer install cleanly and then hit an unsupported runtime on the first
   * dynamic plugin import.
   */
  it('claims only node versions every bundled plugin supports', () => {
    const ours = own.engines.node

    for (const { name, version, engines } of listProductionManifests()) {
      const required = engines?.node
      if (!required) {
        continue
      }

      expect(
        semver.subset(ours, required),
        `our engines.node ${ours} admits versions ${name}@${version} rejects (${required})`,
      ).toBe(true)
    }
  })
})

/*
 * These three plugins serve one framework each and cost ~380ms together on every config load
 * (one per lint worker), so a static import charges a plain TypeScript repo for support it
 * never receives. The bundle is checked, since a static import shows at runtime only as time.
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
 * `tsc --emitDeclarationOnly` treats a `.d.ts` INPUT as already emitted and silently skips it,
 * so a types-only `src/x.d.ts` leaves `dist/` importing a `./x.js` that was never written.
 * Consumers then see `any` where an option type should be, while lint, tests and build pass.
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

/*
 * Importing the package registers a process-wide resolve hook, before antfu's own plugins
 * load, so this runs in a child process. Each project holds a stub `typescript` reporting
 * a version.
 */
describe('typescript resolves to the bundled TypeScript 6 only where a project is on 7', () => {
  function makeProjectWithTypescript(root: string, version: string): string {
    const dir = path.join(root, `ts-${version}`)
    const tsDir = path.join(dir, 'node_modules', 'typescript')
    mkdirSync(tsDir, { recursive: true })
    writeFileSync(
      path.join(tsDir, 'package.json'),
      JSON.stringify({
        name: 'typescript',
        version,
        exports: { './package.json': './package.json', '.': './index.cjs' },
      }),
    )
    const majorMinor = version.split('.').slice(0, 2).join('.')
    writeFileSync(
      path.join(tsDir, 'index.cjs'),
      `module.exports = { versionMajorMinor: '${majorMinor}' }`,
    )
    writeFileSync(
      path.join(dir, 'probe.mjs'),
      `import ts from 'typescript'\nexport default ts.versionMajorMinor\n`,
    )

    return dir
  }

  it('redirects require() and import() from a TypeScript 7 project once the package is imported', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'maninak-ts7-'))

    try {
      const ts7 = makeProjectWithTypescript(root, '7.0.2')
      const ts5 = makeProjectWithTypescript(root, '5.9.3')
      const script = `
        import { createRequire } from 'node:module'
        import { pathToFileURL } from 'node:url'
        import path from 'node:path'
        import nodeModule from 'node:module'
        const events = []
        const register = nodeModule.registerHooks
        nodeModule.registerHooks = (hooks) => {
          events.push('bridge')
          return register(hooks)
        }
        nodeModule.syncBuiltinESMExports()
        register({
          resolve(specifier, context, next) {
            if (specifier === '@typescript-eslint/eslint-plugin') events.push('plugin')
            return next(specifier, context)
          },
        })
        await import(${JSON.stringify(path.resolve('dist/index.js'))})
        const seen = {}
        for (const dir of ${JSON.stringify([ts7, ts5])}) {
          const required = createRequire(path.join(dir, 'probe.cjs'))('typescript')
          const imported = (await import(pathToFileURL(path.join(dir, 'probe.mjs')).href)).default
          seen[path.basename(dir)] = [required.versionMajorMinor, imported]
        }
        console.log(JSON.stringify({ seen, firstEvents: events.slice(0, 2) }))
      `
      const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: root,
        encoding: 'utf8',
      })
      const { seen, firstEvents } = JSON.parse(output.trim().split('\n').at(-1)!) as {
        seen: Record<string, string[]>
        firstEvents: string[]
      }

      expect(seen).toEqual({ 'ts-7.0.2': ['6.0', '6.0'], 'ts-5.9.3': ['5.9', '5.9'] })
      // A plugin antfu imports loads typescript-eslint as it evaluates, so the bridge goes
      // first. If only 'bridge' shows, nothing loads typescript-eslint at import any more, so
      // drop this.
      expect(firstEvents).toEqual(['bridge', 'plugin'])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
