// "Remember Me" on the sign-in page.
//   ticked   (default): stay signed in until signing out (the token stays in localStorage).
//   unticked: the sign-in ends when the browser or the app is closed.
// sessionStorage is cleared when the browser/app closes, so its marker tells a new session
// apart from a page reload.
const REMEMBER_KEY = 'barflow.rememberMe'
const SESSION_KEY = 'barflow.sessionAlive'

/** Call right after a successful sign-in. */
export function setRememberMe(remember) {
  try {
    localStorage.setItem(REMEMBER_KEY, remember ? '1' : '0')
    sessionStorage.setItem(SESSION_KEY, '1')
  } catch { /* storage unavailable */ }
}

/** Call once at startup, before the saved sign-in is read. */
export function applyRememberMe() {
  try {
    if (localStorage.getItem(REMEMBER_KEY) === '0' && !sessionStorage.getItem(SESSION_KEY)) {
      localStorage.removeItem('auth_token')
      localStorage.removeItem('auth_user')
      localStorage.removeItem(REMEMBER_KEY)
    }
  } catch { /* storage unavailable */ }
}

export const rememberedChoice = () => {
  try { return localStorage.getItem(REMEMBER_KEY) !== '0' } catch { return true }
}
