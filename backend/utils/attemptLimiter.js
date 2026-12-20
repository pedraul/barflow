// Wrong verification codes per account, kept in this process's memory.
// After MAX_WRONG_CODES wrong tries within the window the caller cancels the open code, so a
// 6-digit code cannot be guessed by trying many numbers.

export const MAX_WRONG_CODES = 5
const WINDOW_MS = 15 * 60 * 1000
const wrongCodes = new Map() // key -> { count, since }

/** Records a wrong code. Returns true when the account reached the limit (and resets it). */
export function recordWrongCode(key, now = Date.now()) {
  const entry = wrongCodes.get(key)
  const current = entry && now - entry.since < WINDOW_MS ? entry : { count: 0, since: now }
  current.count += 1
  if (current.count >= MAX_WRONG_CODES) {
    wrongCodes.delete(key)
    return true
  }
  wrongCodes.set(key, current)
  return false
}

export function clearWrongCodes(key) {
  wrongCodes.delete(key)
}
