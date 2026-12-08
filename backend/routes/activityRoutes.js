import { Router } from 'express'
import { query } from '../config/database.js'
import authMiddleware from '../middleware/authMiddleware.js'
import roleMiddleware from '../middleware/roleMiddleware.js'
import { buildAuditVisibilityClause } from '../utils/audit.js'

const router = Router()

/**
 * GET /api/activity?page=&limit=&from=&to=&userId=&module=&q=&export=1
 * Owner / manager: every action recorded in the business — who did it, what, and when.
 * Managers see everyone's actions except the owner's (same rule as the audit log).
 * export=1 returns up to 10,000 matching entries at once (for a CSV download).
 */
router.get('/', authMiddleware, roleMiddleware('owner', 'manager'), async (req, res) => {
  try {
    const { where, params } = buildAuditVisibilityClause({
      role: req.user.role,
      businessId: req.user.businessId,
      userId: req.user.id,
      actorName: req.user.full_name || req.user.email,
    })
    const clauses = [where.replace(/^WHERE /, '')]
    const add = (sql, value) => {
      params.push(value)
      clauses.push(sql.replace('?', `$${params.length}`))
    }
    const from = req.query.from ? new Date(req.query.from) : null
    const to = req.query.to ? new Date(req.query.to) : null
    if (from && Number.isFinite(from.getTime())) add('al.created_at >= ?', from.toISOString())
    if (to && Number.isFinite(to.getTime())) add('al.created_at <= ?', to.toISOString())
    if (/^[0-9a-f-]{36}$/i.test(String(req.query.userId || ''))) add('al.actor_id = ?', req.query.userId)
    if (req.query.module) add('al.target_module = ?', String(req.query.module))
    if (String(req.query.q || '').trim()) {
      add("(al.action ILIKE ? OR al.actor_name ILIKE $X)", `%${String(req.query.q).trim().slice(0, 100)}%`)
      clauses[clauses.length - 1] = clauses[clauses.length - 1].replace('$X', `$${params.length}`)
    }
    const filter = `WHERE ${clauses.join(' AND ')}`

    const exporting = ['1', 'true'].includes(String(req.query.export || ''))
    const limit = exporting ? 10000 : Math.min(200, Math.max(10, Number.parseInt(req.query.limit, 10) || 50))
    const page = exporting ? 1 : Math.max(1, Number.parseInt(req.query.page, 10) || 1)

    const [{ rows: countRows }, { rows }] = await Promise.all([
      query(`SELECT COUNT(*)::int AS total FROM audit_logs al ${filter}`, params),
      query(
        `SELECT al.id, al.actor_id, al.actor_name, al.action, al.target_module, al.ip_address, al.created_at,
                u.role AS actor_role
         FROM audit_logs al
         LEFT JOIN users u ON u.id = al.actor_id
         ${filter}
         ORDER BY al.created_at DESC
         LIMIT ${limit} OFFSET ${(page - 1) * limit}`,
        params
      ),
    ])

    // Filter choices: the people and modules of this business's log.
    const [{ rows: people }, { rows: modules }] = await Promise.all([
      query(
        `SELECT id, full_name, role FROM users
         WHERE business_id = $1 ${String(req.user.role).toLowerCase() === 'manager' ? "AND role <> 'owner'" : ''}
         ORDER BY full_name`,
        [req.user.businessId]
      ),
      query(
        `SELECT DISTINCT target_module FROM audit_logs
         WHERE business_id = $1 AND target_module IS NOT NULL
         ORDER BY target_module`,
        [req.user.businessId]
      ),
    ])

    const total = countRows[0]?.total || 0
    res.json({
      logs: rows.map((r) => ({
        id: r.id,
        at: r.created_at ? new Date(r.created_at).toISOString() : null,
        actorId: r.actor_id || null,
        actor: r.actor_name || 'System',
        role: r.actor_role || (r.actor_id ? '' : /^customer/i.test(r.actor_name || '') ? 'customer' : 'system'),
        action: r.action,
        module: r.target_module || '',
        ip: r.ip_address || '',
      })),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      people: people.map((p) => ({ id: p.id, name: p.full_name, role: p.role })),
      modules: modules.map((m) => m.target_module),
    })
  } catch (error) {
    res.status(error.statusCode || 500).json({ error: error.message })
  }
})

export default router
