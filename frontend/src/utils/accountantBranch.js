// The branch an accountant is working in. Accountants serve the whole business:
// every API request carries this choice in the X-Branch-Id header (checked by the server).
// '' = their assigned branch, 'all' = every branch (view only), otherwise a branch id.
// Managers the owner gave other branches (Staff access) use the same choice, limited by
// the server to their own branch and the ones they were given (never 'all').
const KEY = 'barflow.accountantBranchId'

export function getAccountantBranch() {
  try {
    return localStorage.getItem(KEY) || ''
  } catch {
    return ''
  }
}

const NAME_KEY = 'barflow.workingBranchName'

export function setAccountantBranch(branchId, branchName = '') {
  try {
    if (branchId) localStorage.setItem(KEY, branchId)
    else localStorage.removeItem(KEY)
    if (branchId && branchName) localStorage.setItem(NAME_KEY, branchName)
    else localStorage.removeItem(NAME_KEY)
  } catch {
    // Storage unavailable: the assigned branch is used.
  }
}

/** The name of the chosen branch (saved with the choice), or ''. */
export function getWorkingBranchName() {
  try {
    return localStorage.getItem(NAME_KEY) || ''
  } catch {
    return ''
  }
}

export function clearAccountantBranch() {
  setAccountantBranch('')
}

function sessionRole() {
  try {
    const user = JSON.parse(localStorage.getItem('auth_user') || 'null')
    return String(user?.role || '').toLowerCase()
  } catch {
    return ''
  }
}

export function isAccountantSession() {
  return sessionRole() === 'accountant'
}

/** Accountants and managers can work in a branch other than their own. */
export function canChooseBranch() {
  return ['accountant', 'manager'].includes(sessionRole())
}

/** True when an accountant is viewing all branches (records cannot be changed then). */
export function isAllBranchesView() {
  return isAccountantSession() && getAccountantBranch() === 'all'
}
