/*
 * Imported first by the package entry, because a plugin antfu imports loads typescript-eslint
 * while antfu itself loads. It is a tsup entry of its own, because esbuild would otherwise
 * inline this call below every hoisted `import`, after antfu has loaded.
 */

import { registerTypescript6Bridge } from './features/typescript7.js'

registerTypescript6Bridge()
