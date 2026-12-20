// Builds the signed BarFlow install file (APK) to share with testers: `npm run release`.
// Output: mobile/release/BarFlow.apk (latest) plus a copy named with its version. Only the
// KEEP_VERSIONS newest versioned copies are kept; older ones are deleted (every build shared with
// testers is also on its GitHub release, and any version can be rebuilt from its commit).
// Each build gets a higher version number, so phones install it as an update over the last one.
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const mobileDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const signingFile = process.env.BARFLOW_SIGNING || path.join(os.homedir(), 'BarFlow-signing', 'signing.properties')

if (!existsSync(signingFile)) {
  console.error(`The release signing key was not found (${signingFile}).
Copy your BarFlow-signing folder (barflow-release.jks and signing.properties) back into your
user folder, or set BARFLOW_SIGNING to its signing.properties. Use the same key as before:
phones refuse an update signed with a different key.`)
  process.exit(1)
}

// Minutes since 2026-01-01: goes up with every build and stays far below Android's limit.
const now = new Date()
const versionCode = Math.floor((now.getTime() - Date.UTC(2026, 0, 1)) / 60000)
const pad = (n) => String(n).padStart(2, '0')
const versionName = `1.0.${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}.${pad(now.getHours())}${pad(now.getMinutes())}`

const gradle = spawnSync(process.execPath, [
  path.join(mobileDir, 'scripts', 'gradle.mjs'),
  'assembleRelease',
  `-PbarflowVersionCode=${versionCode}`,
  `-PbarflowVersionName=${versionName}`,
], { stdio: 'inherit' })
if (gradle.status !== 0) process.exit(gradle.status ?? 1)

const built = path.join(mobileDir, 'android', 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk')
if (!existsSync(built)) {
  console.error('The build finished without a signed APK (app-release.apk). Check signing.properties.')
  process.exit(1)
}

const outDir = path.join(mobileDir, 'release')
mkdirSync(outDir, { recursive: true })
const latest = path.join(outDir, 'BarFlow.apk')
copyFileSync(built, latest)
copyFileSync(built, path.join(outDir, `BarFlow-${versionName}.apk`))

// Keep the folder small: the newest versioned copies only (names sort by date and time).
const KEEP_VERSIONS = 3
const versioned = readdirSync(outDir).filter((name) => /^BarFlow-\d+\.\d+\.\d{8}\.\d{4}\.apk$/.test(name)).sort()
for (const old of versioned.slice(0, Math.max(0, versioned.length - KEEP_VERSIONS))) {
  unlinkSync(path.join(outDir, old))
  console.log(`Removed old build ${old}`)
}

console.log(`
BarFlow ${versionName} (version code ${versionCode}) is ready to share:
  ${latest}  (${(statSync(latest).size / 1024 / 1024).toFixed(1)} MB)`)
