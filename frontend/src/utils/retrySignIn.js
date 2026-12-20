// Signing in while the server restarts (after an update) or wakes up (the hosting sleeps when it
// is idle) gets no answer for a few seconds. Instead of failing at once, try again a few times.

const WAITS_MS = [2000, 4000, 6000, 8000, 10000]

/** True when the server gave no usable answer: no connection, or the host's gateway errors. */
export const serverUnreachable = (err) => Boolean(err?.isAxiosError) && (!err.response || [502, 503, 504].includes(err.response.status))

/** Runs `send`; while the server is unreachable, waits and tries again (about 30 seconds in all). */
export async function retrySignIn(send, { onWait } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await send()
    } catch (err) {
      if (!serverUnreachable(err) || attempt >= WAITS_MS.length) throw err
      onWait?.(attempt + 1)
      await new Promise((resolve) => setTimeout(resolve, WAITS_MS[attempt]))
    }
  }
}

/** The message for a failed sign-in: the server's reason, or what went wrong on the way. */
export function signInError(err, t) {
  if (serverUnreachable(err)) return t("Can't reach the BarFlow server right now. Check the internet connection and try again.")
  if (err?.isAxiosError) return err.response?.data?.error || err.response?.data?.message || t('Login failed. Please try again.')
  return err?.message || t('Login failed. Please try again.')
}
