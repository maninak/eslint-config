/* The official Nuxt flat config, loaded only for a consumer that has Nuxt installed. */

import type antfu from '@antfu/eslint-config'

export async function getNuxtConfigs(): Promise<Parameters<typeof antfu>['1'][]> {
  try {
    const { createConfigForNuxt } = await import('@nuxt/eslint-config/flat')
    const configs = await createConfigForNuxt({})
    const arr = Array.isArray(configs) ? configs : [configs]

    // Nuxt's config registers `eslint-plugin-import` under the `import` key antfu already
    // uses for its own fork, and flat config rejects two distinct plugins under one key, so
    // the Nuxt block is dropped and antfu's import rules keep applying
    return arr.filter((block) => !block?.plugins?.['import']).map(makeNuxtGlobsWorkspaceWide)
  } catch (error) {
    // `@nuxt/eslint-config` is a dependency of this package, so any failure here is a real one
    console.warn(
      `[@maninak/eslint-config] Nuxt was detected, but its official ESLint config failed to ` +
        `load, so the Nuxt rules and convention-file exemptions are off:`,
      error,
    )

    return []
  }
}

/**
 * Prefixes each glob of `block` not already globstar-anchored or absolute with a leading `**`
 * segment, so the exemptions Nuxt anchors at the lint root also match a Nuxt app in a
 * workspace sub-package.
 *
 * A leading globstar matches zero segments too, so a Nuxt app at the lint root still matches.
 * Only `nuxt/disables/routes` relaxes rules. `nuxt/vue/single-root` and `nuxt/pages` add
 * errors, which the broadened globs also apply to a `pages/` or `layouts/` dir outside the
 * Nuxt app.
 */
function makeNuxtGlobsWorkspaceWide<T extends { files?: unknown }>(block: T): T {
  if (!Array.isArray(block.files)) {
    return block
  }

  const files = (block.files as unknown[]).map((glob) =>
    typeof glob === 'string' && !glob.startsWith('**/') && !glob.startsWith('/')
      ? `**/${glob}`
      : glob,
  )

  return { ...block, files }
}
