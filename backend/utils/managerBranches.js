import { query } from '../config/database.js'

// Other branches the owner lets a manager run, besides the manager's own branch.
// The manager picks the branch they work in at the top of the screen (X-Branch-Id header,
// checked in authMiddleware against this list).

let tableReady = null

/** Creates the table on first use (no migration needed on the live server). */
export function ensureManagerBranchTable() {
  if (!tableReady) {
    tableReady = query(
      `CREATE TABLE IF NOT EXISTS manager_branch_access (
         business_id UUID NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
         user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
         branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
         granted_by UUID REFERENCES users(id) ON DELETE SET NULL,
         granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
         PRIMARY KEY (user_id, branch_id)
       );
       CREATE INDEX IF NOT EXISTS manager_branch_access_business_idx ON manager_branch_access (business_id);`
    ).catch((error) => {
      tableReady = null
      throw error
    })
  }
  return tableReady
}

export const isUuid = (value) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''))

/** The active branches the owner gave this manager (their own branch not included). */
export async function grantedBranches(userId, businessId) {
  await ensureManagerBranchTable()
  const { rows } = await query(
    `SELECT b.id, b.name, b.address, b.is_main
     FROM manager_branch_access a
     JOIN branches b ON b.id = a.branch_id AND b.business_id = a.business_id AND b.is_active = TRUE
     JOIN users u ON u.id = a.user_id AND u.business_id = a.business_id
     WHERE a.user_id = $1 AND a.business_id = $2
       AND b.id IS DISTINCT FROM u.branch_id
     ORDER BY b.is_main DESC NULLS LAST, b.name`,
    [userId, businessId]
  )
  return rows
}

/** The branch row when this manager was given `branchId` (and it is active), otherwise null. */
export async function grantedBranch(userId, businessId, branchId) {
  if (!isUuid(branchId)) return null
  await ensureManagerBranchTable()
  const { rows } = await query(
    `SELECT b.id, b.name
     FROM manager_branch_access a
     JOIN branches b ON b.id = a.branch_id AND b.business_id = a.business_id AND b.is_active = TRUE
     WHERE a.user_id = $1 AND a.business_id = $2 AND a.branch_id = $3
     LIMIT 1`,
    [userId, businessId, branchId]
  )
  return rows[0] || null
}

/** Owner view: every manager's extra branch ids, keyed by user id. */
export async function grantedBranchIdsByUser(businessId) {
  await ensureManagerBranchTable()
  const { rows } = await query(
    'SELECT user_id, branch_id FROM manager_branch_access WHERE business_id = $1',
    [businessId]
  )
  const map = new Map()
  for (const r of rows) {
    const key = String(r.user_id)
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(String(r.branch_id))
  }
  return map
}
