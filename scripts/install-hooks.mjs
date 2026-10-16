// Installs simple-git-hooks on `prepare`, silently skipped without a .git folder or the binary
import { execSync } from 'node:child_process'
import { existsSync } from 'node:fs'

// The local binary, because npx would try to download an uncached package and fail offline
const binary = 'node_modules/.bin/simple-git-hooks'

if (existsSync('.git') && existsSync(binary)) {
  execSync(binary, { stdio: 'inherit' })
}
