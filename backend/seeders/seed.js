import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import { query } from '../config/database.js'
import { isProductionLike } from '../config/jwt.js'

// Demo data for a developer's own computer: the business "BarFlow Demo", its branches, one
// account per role, a platform admin, products and a subscription.
//
//   - Demo passwords are random and printed once, when the accounts are created. (They used to be
//     fixed and published in this file: owner123, admin123..., so anyone could sign in.)
//   - On a live server (production, Render, Vercel) no demo business or demo account is ever
//     created. The first platform admin comes from PLATFORM_ADMIN_EMAIL and
//     PLATFORM_ADMIN_PASSWORD, only while there is no platform admin yet.
//   - At start-up the server warns about accounts that still use an old published demo password
//     (warnAboutDemoPasswords).

// [name, email, role, branch, username]
const SEED_USERS = [
  ['Aline Uwimana', 'aline@barflow.rw', 'owner', 'Head Office', 'owner'],
  ['Eric Niyonzima', 'eric@barflow.rw', 'manager', 'Kigali Heights', 'manager'],
  ['Claudine Mukamana', 'claudine@barflow.rw', 'accountant', 'Head Office', 'accountant'],
  ['David Habimana', 'david@barflow.rw', 'waiter', 'Kigali Heights', 'waiter'],
]
const DEMO_ADMIN_EMAIL = 'admin@barflow.com'

// The passwords demo accounts had before they were random. Databases made with older versions
// may still have them.
const PUBLISHED_DEMO_PASSWORDS = {
  'aline@barflow.rw': 'owner123',
  'owner@barflow.rw': 'owner123',
  'eric@barflow.rw': 'manager123',
  'claudine@barflow.rw': 'accountant123',
  'david@barflow.rw': 'waiter123',
  'admin@barflow.com': 'admin123',
}

const MIN_ADMIN_PASSWORD_LENGTH = 12
const randomPassword = () => crypto.randomBytes(12).toString('base64url')

const SEED_PRODUCTS = [
  { name: 'Mutzig', category: 'Beer', price: 2500, cost: 1800, stock: 200, unit: 'Bottle' },
  { name: 'Primus', category: 'Beer', price: 2000, cost: 1500, stock: 300, unit: 'Bottle' },
  { name: 'Heineken', category: 'Beer', price: 3500, cost: 2500, stock: 150, unit: 'Bottle' },
  { name: 'Skol', category: 'Beer', price: 2000, cost: 1400, stock: 250, unit: 'Bottle' },
  { name: 'Turbo King', category: 'Beer', price: 2500, cost: 1800, stock: 180, unit: 'Bottle' },
  { name: 'Amstel', category: 'Beer', price: 3000, cost: 2200, stock: 120, unit: 'Bottle' },
  { name: 'Coca-Cola', category: 'Soft Drinks', price: 1000, cost: 600, stock: 500, unit: 'Can' },
  { name: 'Fanta Orange', category: 'Soft Drinks', price: 1000, cost: 600, stock: 400, unit: 'Can' },
  { name: 'Sprite', category: 'Soft Drinks', price: 1000, cost: 600, stock: 400, unit: 'Can' },
  { name: 'Mountain Dew', category: 'Soft Drinks', price: 1000, cost: 600, stock: 300, unit: 'Can' },
  { name: 'Water (1.5L)', category: 'Soft Drinks', price: 800, cost: 400, stock: 200, unit: 'Bottle' },
  { name: 'Johnnie Walker Red', category: 'Whisky', price: 15000, cost: 10000, stock: 50, unit: 'Bottle' },
  { name: 'Johnnie Walker Black', category: 'Whisky', price: 25000, cost: 18000, stock: 30, unit: 'Bottle' },
  { name: 'Jameson', category: 'Whisky', price: 20000, cost: 14000, stock: 40, unit: 'Bottle' },
  { name: 'Chivas Regal 12', category: 'Whisky', price: 30000, cost: 22000, stock: 20, unit: 'Bottle' },
  { name: 'Smirnoff Red', category: 'Vodka', price: 12000, cost: 8000, stock: 60, unit: 'Bottle' },
  { name: 'Absolut Vodka', category: 'Vodka', price: 15000, cost: 10000, stock: 40, unit: 'Bottle' },
  { name: 'Cîroc', category: 'Vodka', price: 20000, cost: 14000, stock: 25, unit: 'Bottle' },
  { name: 'Baileys Irish Cream', category: 'Liqueur', price: 18000, cost: 13000, stock: 30, unit: 'Bottle' },
  { name: 'Amarula', category: 'Liqueur', price: 15000, cost: 10000, stock: 35, unit: 'Bottle' },
  { name: 'Jägermeister', category: 'Liqueur', price: 20000, cost: 14000, stock: 25, unit: 'Bottle' },
  { name: 'Hennessy VS', category: 'Cognac', price: 35000, cost: 25000, stock: 20, unit: 'Bottle' },
  { name: 'Martell VS', category: 'Cognac', price: 30000, cost: 22000, stock: 15, unit: 'Bottle' },
  { name: 'Rwandan Gin', category: 'Gin', price: 8000, cost: 5000, stock: 80, unit: 'Bottle' },
  { name: 'Bombay Sapphire', category: 'Gin', price: 18000, cost: 12000, stock: 30, unit: 'Bottle' },
  { name: 'Red Bull', category: 'Energy Drinks', price: 2500, cost: 1500, stock: 200, unit: 'Can' },
  { name: 'Monster Energy', category: 'Energy Drinks', price: 3000, cost: 2000, stock: 150, unit: 'Can' },
  { name: 'Orange Juice (Fresh)', category: 'Juices', price: 2000, cost: 1000, stock: 80, unit: 'Glass' },
  { name: 'Pineapple Juice (Fresh)', category: 'Juices', price: 2000, cost: 1000, stock: 80, unit: 'Glass' },
  { name: 'Chapati & Beans', category: 'Food', price: 3000, cost: 1500, stock: 50, unit: 'Plate' },
  { name: 'Brochettes (Beef)', category: 'Food', price: 1500, cost: 800, stock: 200, unit: 'Stick' },
  { name: 'Brochettes (Chicken)', category: 'Food', price: 2000, cost: 1000, stock: 150, unit: 'Stick' },
  { name: 'Fries (Large)', category: 'Food', price: 2500, cost: 1000, stock: 100, unit: 'Portion' },
  { name: 'Samosas (3 pcs)', category: 'Food', price: 2000, cost: 800, stock: 80, unit: 'Plate' },
  { name: 'Nyama Choma (1kg)', category: 'Food', price: 12000, cost: 7000, stock: 30, unit: 'Kg' },
]

function printCreatedAccounts(created) {
  if (!created.length) return
  console.log('')
  console.log('Demo accounts created. Save these passwords now: they are not shown again.')
  for (const { label, login, password } of created) console.log(`  ${label.padEnd(16)} ${login.padEnd(24)} ${password}`)
  console.log('')
}

/** The first platform admin, when there is none yet. */
async function ensureFirstPlatformAdmin(created, { live }) {
  const { rows: existingAdmins } = await query('SELECT id FROM platform_admins LIMIT 1')
  if (existingAdmins.length) return

  const envEmail = String(process.env.PLATFORM_ADMIN_EMAIL || '').trim()
  const envPassword = String(process.env.PLATFORM_ADMIN_PASSWORD || '')
  if (envPassword && envPassword.length < MIN_ADMIN_PASSWORD_LENGTH) {
    console.error(`[seed] PLATFORM_ADMIN_PASSWORD must be at least ${MIN_ADMIN_PASSWORD_LENGTH} characters: no platform admin created.`)
    return
  }
  if (live && !(envEmail && envPassword)) {
    console.log('[seed] No platform admin yet: set PLATFORM_ADMIN_EMAIL and PLATFORM_ADMIN_PASSWORD to create the first one.')
    return
  }
  const email = envEmail || DEMO_ADMIN_EMAIL
  const password = envPassword || randomPassword()
  await query(
    `INSERT INTO platform_admins (email, password_hash, full_name, role, is_active)
     VALUES ($1, $2, $3, $4, TRUE)`,
    [email, await bcrypt.hash(password, 10), 'Super Admin', 'super_admin']
  )
  if (envPassword) console.log(`[seed] Created platform admin ${email} (password from PLATFORM_ADMIN_PASSWORD).`)
  else created.push({ label: 'Platform admin', login: email, password })
}

async function ensurePlans() {
  const { rows: existingPlans } = await query('SELECT id FROM subscription_plans LIMIT 1')
  if (existingPlans.length) return
  await query(
    `INSERT INTO subscription_plans (name, description, price_monthly, price_yearly, features, discount_quarterly, discount_annually, is_active, sort_order)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      'Pro', 'Full platform access with monthly, quarterly, or annual billing', 48000, 460800,
      JSON.stringify(['Unlimited branches', 'Unlimited users', 'Full inventory suite', 'Priority support', 'Analytics dashboard', 'Custom integrations']),
      8, 14, true, 1,
    ]
  )
  console.log('Subscription plan seeded.')
}

export async function seed() {
  const created = []

  if (isProductionLike()) {
    console.log('[seed] Live server: the demo business and demo accounts are never created here.')
    await ensureFirstPlatformAdmin(created, { live: true })
    await ensurePlans()
    return
  }

  const { rows: existingBiz } = await query('SELECT id FROM businesses LIMIT 1')

  if (!existingBiz.length) {
    const business = (await query(`INSERT INTO businesses (name, slug) VALUES ('BarFlow Demo', 'barflow-demo') RETURNING id`)).rows[0]

    const branchRows = await Promise.all(
      [
        ['Head Office', 'KG 123 St', true],
        ['Kigali Heights', 'KG 456 Ave', true],
        ['Remera Branch', 'KG 789 Rd', false],
      ].map(([name, address, isActive]) =>
        query(
          `INSERT INTO branches (business_id, name, address, is_active) VALUES ($1, $2, $3, $4) RETURNING id, name`,
          [business.id, name, address, isActive]
        )
      )
    )
    const branchByName = Object.fromEntries(branchRows.map((r) => [r.rows[0].name, r.rows[0].id]))

    for (const [name, email, role, branchName, username] of SEED_USERS) {
      const password = randomPassword()
      await query(
        `INSERT INTO users (business_id, branch_id, full_name, email, username, password_hash, role, salary, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)`,
        [business.id, branchByName[branchName], name, email, username, await bcrypt.hash(password, 10), role, role === 'owner' ? 0 : 450000]
      )
      created.push({ label: role, login: `${username} / ${email}`, password })
    }

    await ensureFirstPlatformAdmin(created, { live: false })

    for (const product of SEED_PRODUCTS) {
      const { rows } = await query(
        `INSERT INTO products (business_id, branch_id, name, category, selling_price, cost_price, quantity, stock_unit, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)
         RETURNING id`,
        [business.id, branchByName['Head Office'], product.name, product.category, product.price, product.cost, product.stock, product.unit]
      )
      await query(
        `INSERT INTO branch_stock (branch_id, product_id, quantity, updated_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (branch_id, product_id) DO UPDATE
         SET quantity = EXCLUDED.quantity, updated_at = NOW()`,
        [branchByName['Head Office'], rows[0].id, product.stock]
      )
    }

    await query(`INSERT INTO subscriptions (business_id, status, plan, payment_status, is_active, current_period_end) VALUES ($1, 'active', 'Pro', 'verified', TRUE, NOW() + INTERVAL '1 year')`, [business.id])

    await query(
      `INSERT INTO audit_logs (business_id, actor_name, action, entity_type)
       VALUES ($1, 'Owner', 'Created the initial staff accounts.', 'user')`,
      [business.id]
    )

    console.log(`Seed data inserted with ${SEED_PRODUCTS.length} products and platform admin.`)
  } else {
    console.log('Business already exists, ensuring users exist...')

    const { rows: ownerUsers } = await query("SELECT id FROM users WHERE role = 'owner' LIMIT 1")
    if (!ownerUsers.length) {
      const business = existingBiz[0]
      const { rows: branches } = await query('SELECT id FROM branches WHERE business_id = $1 LIMIT 1', [business.id])
      const branchId = branches.length ? branches[0].id : null

      const [name, email, , , username] = SEED_USERS.find((u) => u[2] === 'owner')
      const password = randomPassword()
      await query(
        `INSERT INTO users (business_id, branch_id, full_name, email, username, password_hash, role, salary, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE)`,
        [business.id, branchId, name, email, username, await bcrypt.hash(password, 10), 'owner', 0]
      )
      created.push({ label: 'owner', login: `${username} / ${email}`, password })
      console.log('Created missing owner user for existing business.')
    }

    await ensureFirstPlatformAdmin(created, { live: false })
  }

  await ensurePlans()
  printCreatedAccounts(created)
}

/**
 * Start-up check: active accounts that still have a published demo password (anyone can sign in
 * to them). Logs the accounts to change; it does not block them.
 */
export async function warnAboutDemoPasswords() {
  const exposed = []
  for (const [email, password] of Object.entries(PUBLISHED_DEMO_PASSWORDS)) {
    const { rows } = await query(
      `SELECT 'staff' AS kind, password_hash FROM users WHERE LOWER(email) = $1 AND is_active = TRUE
       UNION ALL
       SELECT 'platform admin' AS kind, password_hash FROM platform_admins WHERE LOWER(email) = $1 AND is_active = TRUE`,
      [email]
    )
    for (const row of rows) {
      if (row.password_hash && await bcrypt.compare(password, row.password_hash)) exposed.push(`${email} (${row.kind})`)
    }
  }
  if (!exposed.length) return []
  const message = `[security] These accounts still use a published demo password, so anyone can sign in to them: ${exposed.join(', ')}. Change their passwords now.`
  if (isProductionLike()) console.error(message)
  else console.warn(message)
  return exposed
}
