// Installs the BarFlow app on a phone connected by USB and opens it.
//   node scripts/phone.mjs check    -> is a phone connected and allowed? (before building)
//   node scripts/phone.mjs install  -> install the built APK and open the app
// Used by `npm run phone` (check, build, install).
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const mobileDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const apk = path.join(mobileDir, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
const appId = JSON.parse(readFileSync(path.join(mobileDir, 'capacitor.config.json'), 'utf8')).appId
const mode = process.argv[2] || 'install'

// adb comes with the Android SDK (installed by Android Studio).
function findAdb() {
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb'
  const sdkDirs = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
    path.join(os.homedir(), 'Library', 'Android', 'sdk'),
    path.join(os.homedir(), 'Android', 'Sdk'),
  ].filter(Boolean)
  const found = sdkDirs.map((dir) => path.join(dir, 'platform-tools', exe)).find((file) => existsSync(file))
  return found || 'adb'
}
const adb = findAdb()
const run = (args) => spawnSync(adb, args, { encoding: 'utf8' })

function fail(lines) {
  console.error(['', ...lines, ''].join('\n'))
  process.exit(1)
}

function connectedPhone() {
  const result = run(['devices'])
  if (result.error) {
    fail(['adb (the Android phone tool) was not found. Install Android Studio, or set ANDROID_HOME to the Android SDK folder.'])
  }
  const rows = result.stdout.split(/\r?\n/).slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter(([serial, state]) => serial && state)
  const ready = rows.find(([, state]) => state === 'device')
  if (ready) return ready[0]
  if (rows.some(([, state]) => state === 'unauthorized')) {
    fail([
      'The phone is connected but has not allowed this computer yet.',
      'Unlock the phone and tap "Allow" on "Allow USB debugging?" (tick "Always allow"), then run the command again.',
    ])
  }
  fail([
    'No phone found.',
    '  1. Connect the phone with a USB data cable.',
    '  2. On the phone: Settings > System > Developer options > turn on "USB debugging".',
    '  3. Tap the USB notification on the phone and choose "File transfer".',
    '  4. Tap "Allow" if the phone asks "Allow USB debugging?".',
    'Then run the command again.',
  ])
}

const serial = connectedPhone()
if (mode === 'check') {
  console.log(`Phone connected (${serial}).`)
  process.exit(0)
}

if (!existsSync(apk)) fail(['The app has not been built yet. Run: npm run apk'])

console.log(`Installing BarFlow on the phone (${serial})...`)
const install = run(['-s', serial, 'install', '-r', apk])
const output = `${install.stdout || ''}${install.stderr || ''}`
if (install.status !== 0 || !/Success/.test(output)) {
  if (/INSTALL_FAILED_UPDATE_INCOMPATIBLE/.test(output)) {
    fail([
      'The BarFlow app already on the phone was built on another computer, so it cannot be updated from here.',
      'Remove it from the phone (long-press the BarFlow icon > Uninstall), then run the command again.',
    ])
  }
  fail(['Installing failed:', output.trim()])
}

run(['-s', serial, 'shell', 'monkey', '-p', appId, '-c', 'android.intent.category.LAUNCHER', '1'])
console.log('Installed and opened BarFlow on the phone. Unlock it with your fingerprint or PIN.')
