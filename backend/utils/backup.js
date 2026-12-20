import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFile } from 'child_process'

/**
 * Where database backups are written: BACKUP_DIR, else the BarFlow-backups folder in the home
 * folder of the account running the server (on Windows C:\Users\<name>\BarFlow-backups, which
 * only that account can open). Never inside the project: backups hold every business's data
 * and must not end up in git or in a shared project folder.
 */
export function backupDirectory() {
  const configured = String(process.env.BACKUP_DIR || '').trim()
  return path.resolve(configured || path.join(os.homedir(), 'BarFlow-backups'))
}

function getDatabaseUri() {
  if (process.env.DATABASE_URL) {
    return process.env.DATABASE_URL
  }
  const database = process.env.PGDATABASE || process.env.PGDATABASE
  if (database) {
    return database
  }
  throw new Error('Database connection information is not available for backup/restore.')
}

export async function createBackup(backupPath) {
  const outputPath = backupPath || path.join(backupDirectory(), `backup-${Date.now()}.dump`)
  fs.mkdirSync(path.dirname(outputPath), { recursive: true })

  return new Promise((resolve, reject) => {
    const pgDump = process.env.PGDUMP_PATH || 'pg_dump'
    const dbUri = getDatabaseUri()
    const args = ['--format=custom', '--file', outputPath, `--dbname=${dbUri}`]
    execFile(pgDump, args, { env: process.env }, (err, _stdout, stderr) => {
      if (err) {
        return reject(new Error(`Backup failed: ${stderr || err.message}`))
      }
      resolve(outputPath)
    })
  })
}

export async function restoreBackup(backupPath) {
  if (!fs.existsSync(backupPath)) {
    throw new Error('Backup file does not exist.')
  }

  return new Promise((resolve, reject) => {
    const pgRestore = process.env.PGRESTORE_PATH || 'pg_restore'
    const dbUri = getDatabaseUri()
    const args = ['--clean', '--if-exists', '--verbose', `--dbname=${dbUri}`, backupPath]
    execFile(pgRestore, args, { env: process.env }, (err, _stdout, stderr) => {
      if (err) {
        return reject(new Error(`Restore failed: ${stderr || err.message}`))
      }
      resolve(backupPath)
    })
  })
}

export default { createBackup, restoreBackup, backupDirectory }
