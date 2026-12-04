// Builds the web frontend (../frontend) into mobile/www for the app, pointed at the live
// API from app-config.json instead of the localhost values in frontend/.env.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const mobileDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const frontendDir = path.resolve(mobileDir, '..', 'frontend')
const config = JSON.parse(readFileSync(path.join(mobileDir, 'app-config.json'), 'utf8'))

if (!config.apiUrl) {
  console.error('app-config.json: "apiUrl" is required (the live backend, e.g. https://your-api.onrender.com).')
  process.exit(1)
}
if (!config.publicWebsiteUrl) {
  console.warn('app-config.json: "publicWebsiteUrl" is empty. Customer QR codes and payment links printed from the app will not open on customers\' phones until it is set.')
}

const vite = path.join(frontendDir, 'node_modules', 'vite', 'bin', 'vite.js')
if (!existsSync(vite)) {
  console.error('The frontend dependencies are missing. Run `npm install` in the frontend folder first.')
  process.exit(1)
}

// Variables already in the environment take priority over frontend/.env files.
const env = {
  ...process.env,
  VITE_API_URL: config.apiUrl,
  VITE_PUBLIC_APP_URL: config.publicWebsiteUrl || '',
}
const result = spawnSync(process.execPath, [vite, 'build', '--outDir', path.join(mobileDir, 'www'), '--emptyOutDir'], {
  cwd: frontendDir,
  env,
  stdio: 'inherit',
})
process.exit(result.status ?? 1)
