// Builds the web frontend (../frontend) into mobile/www for the app.
// The HTTPS backend URL is configured in app-config.json and certificate-validated by Android.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const mobileDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const frontendDir = path.resolve(mobileDir, '..', 'frontend')
const config = JSON.parse(readFileSync(path.join(mobileDir, 'app-config.json'), 'utf8'))

const apiUrl = String(config.apiUrl || '').trim()
if (!apiUrl) {
  console.error('Set "apiUrl" in mobile/app-config.json to the backend HTTPS URL before building the app.')
  process.exit(1)
}

let parsedApiUrl
try {
  parsedApiUrl = new URL(apiUrl)
} catch {
  console.error('"apiUrl" in mobile/app-config.json must be a valid absolute HTTPS URL.')
  process.exit(1)
}
if (parsedApiUrl.protocol !== 'https:' || parsedApiUrl.username || parsedApiUrl.password) {
  console.error('"apiUrl" must use HTTPS and must not contain embedded credentials.')
  process.exit(1)
}

const publicWebsiteUrl = String(config.publicWebsiteUrl || '').trim()
if (publicWebsiteUrl) {
  let parsedPublicUrl
  try {
    parsedPublicUrl = new URL(publicWebsiteUrl)
  } catch {
    console.error('"publicWebsiteUrl" in mobile/app-config.json must be a valid absolute HTTPS URL.')
    process.exit(1)
  }
  if (parsedPublicUrl.protocol !== 'https:' || parsedPublicUrl.username || parsedPublicUrl.password) {
    console.error('"publicWebsiteUrl" must use HTTPS and must not contain embedded credentials.')
    process.exit(1)
  }
}
console.log(`The app will use the backend at ${apiUrl} (from app-config.json).`)

const vite = path.join(frontendDir, 'node_modules', 'vite', 'bin', 'vite.js')
if (!existsSync(vite)) {
  console.error('The frontend dependencies are missing. Run `npm install` in the frontend folder first.')
  process.exit(1)
}

// Variables already in the environment take priority over frontend/.env files.
const env = {
  ...process.env,
  VITE_API_URL: apiUrl,
  VITE_PUBLIC_APP_URL: publicWebsiteUrl,
}
const result = spawnSync(process.execPath, [vite, 'build', '--outDir', path.join(mobileDir, 'www'), '--emptyOutDir'], {
  cwd: frontendDir,
  env,
  stdio: 'inherit',
})
process.exit(result.status ?? 1)
