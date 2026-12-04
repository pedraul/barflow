// Runs a Gradle task in mobile/android (e.g. assembleDebug), using Android Studio's
// bundled Java when JAVA_HOME is not set.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const androidDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'android')
const task = process.argv[2] || 'assembleDebug'
// Extra Gradle arguments, e.g. -PbarflowVersionCode=123 (values without spaces)
const extraArgs = process.argv.slice(3)

const env = { ...process.env }
if (!env.JAVA_HOME) {
  const candidates = [
    'C:\\Program Files\\Android\\Android Studio\\jbr',
    '/Applications/Android Studio.app/Contents/jbr/Contents/Home',
    '/opt/android-studio/jbr',
  ]
  const found = candidates.find((dir) => existsSync(dir))
  if (found) env.JAVA_HOME = found
  else console.warn('JAVA_HOME is not set and Android Studio was not found; Gradle needs Java to build.')
}

const isWindows = process.platform === 'win32'
const result = isWindows
  ? spawnSync('cmd.exe', ['/d', '/c', '.\\gradlew.bat', task, ...extraArgs], { cwd: androidDir, env, stdio: 'inherit' })
  : spawnSync('./gradlew', [task, ...extraArgs], { cwd: androidDir, env, stdio: 'inherit' })

if (result.status === 0 && task === 'assembleDebug') {
  console.log(`\nAPK: ${path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')}`)
}
process.exit(result.status ?? 1)
