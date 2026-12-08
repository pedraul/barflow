import { usePreferences } from '../../context/PreferencesContext'
import React, { useEffect, useState, useMemo } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { createWaiterOrder, fetchMyTables } from '../../api/endpoints'

// Table selection: '' = not chosen yet, WALK_IN = no table, otherwise the table number.
const WALK_IN = 'walk-in'
const normalizeStoredTable = (value) => {
  const v = String(value || '').trim()
  if (!v) return ''
  if (v === WALK_IN) return WALK_IN
  // Old builds stored "Walk-in customer" automatically; make the waiter choose again.
  if (/^walk[ -]?in/i.test(v)) return ''
  return v
}

const money = (v) =>
  'RWF ' +
  Number(v || 0).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })

export default function WaiterCart() {
  const { t } = usePreferences()
  const navigate = useNavigate()
  const { user } = useAuth()
  const [cart, setCart] = useState([])
  const [table, setTable] = useState('')
  const [error, setError] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  const [tables, setTables] = useState([])
  const [tablesLoaded, setTablesLoaded] = useState(false)
  // Whether the branch has tables at all: a waiter only gets the tables assigned to them.
  const [branchHasTables, setBranchHasTables] = useState(false)

  // The waiter's own tables (the same ones that have printed QR codes) for the picker.
  useEffect(() => {
    let cancelled = false
    fetchMyTables()
      .then((data) => {
        if (cancelled) return
        setTables(Array.isArray(data?.tables) ? data.tables : [])
        setBranchHasTables(Number(data?.branchTableCount) > 0)
      })
      .catch(() => { if (!cancelled) setTables([]) })
      .finally(() => { if (!cancelled) setTablesLoaded(true) })
    return () => { cancelled = true }
  }, [])

  const chooseTable = (value) => {
    const next = String(value ?? '')
    setTable(next)
    setError(null)
    try {
      if (next) sessionStorage.setItem('waiter_table', next)
      else sessionStorage.removeItem('waiter_table')
    } catch { /* storage unavailable */ }
  }

  useEffect(() => {
    if (!tablesLoaded || !branchHasTables || !table || table === WALK_IN) return
    if (!tables.some((tb) => String(tb.tableNumber) === table)) chooseTable('')
  }, [tablesLoaded, branchHasTables, tables, table])

  useEffect(() => {
    const storedBiz = sessionStorage.getItem('waiter_business_id') || ''
    const currentBiz = user?.businessId ? String(user.businessId) : ''
    if (storedBiz && currentBiz && storedBiz !== currentBiz) {
      sessionStorage.removeItem('waiter_cart')
      sessionStorage.removeItem('waiter_table')
      sessionStorage.removeItem('waiter_business_id')
      setCart([])
      setTable('')
    }
    if (!storedBiz && currentBiz) {
      const storedCart = JSON.parse(sessionStorage.getItem('waiter_cart') || '[]')
      if (storedCart.length > 0) {
        sessionStorage.removeItem('waiter_cart')
        sessionStorage.removeItem('waiter_table')
        sessionStorage.setItem('waiter_business_id', currentBiz)
        setCart([])
        setTable('')
        return
      }
    }
    try {
      const storedCart = JSON.parse(sessionStorage.getItem('waiter_cart') || '[]')
      const storedTable = sessionStorage.getItem('waiter_table') || ''
      setCart(storedCart)
      setTable(normalizeStoredTable(storedTable))
    } catch {
      setCart([])
    }
  }, [user?.businessId])

  const cartTotal = useMemo(
    () => cart.reduce((sum, i) => sum + i.price * i.quantity, 0),
    [cart]
  )
  const cartCount = useMemo(
    () => cart.reduce((sum, i) => sum + i.quantity, 0),
    [cart]
  )

  const changeQty = (productId, delta) => {
    setCart((prev) =>
      prev
        .map((i) => (i.productId === productId ? { ...i, quantity: i.quantity + delta } : i))
        .filter((i) => i.quantity > 0)
    )
  }

  const removeItem = (productId) => {
    setCart((prev) => prev.filter((i) => i.productId !== productId))
  }

  const handleSubmit = async () => {
    setError(null)
    if (!cart.length) {
      setError(t("Cart is empty."))
      return
    }
    if (!table) {
      setError(t("Select the table this order is for (or Walk-in) before placing it."))
      document.querySelector('.waiter-table-picker')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }
    const tableLabel = table === WALK_IN ? 'Walk-in customer' : String(table).trim()
    setSubmitting(true)
    try {
      const result = await createWaiterOrder({
        customer: tableLabel,
        items: cart.map((i) => ({
          productId: i.productId,
          name: i.name,
          quantity: i.quantity,
          price: i.price,
        })),
      })

      sessionStorage.removeItem('waiter_cart')
      sessionStorage.removeItem('waiter_table')

      navigate('/waiter/checkout', {
        state: {
          order: {
            id: result.id,
            orderNumber: result.orderNumber,
            tableNumber: result.tableNumber || tableLabel,
            orderType: result.orderType,
            total: result.total,
            subtotal: result.subtotal,
            tax: result.tax,
            items: result.items,
            waiterName: user?.name || 'Waiter',
          },
        },
      })
    } catch (err) {
      const backendMessage = err.response?.data?.error || err.message
      setError(backendMessage || t("Failed to place order."))
    } finally {
      setSubmitting(false)
    }
  }

  if (cart.length === 0 && !submitting) {
    return (
      <div className="page waiter-cart">
        <div className="user-page-heading">
          <div>
            <p className="eyebrow">{t("Waiter workspace")}</p>
            <h1>{t("Customer's cart")}</h1>
          </div>
        </div>
        <section className="section-card" style={{ textAlign: 'center', padding: '48px 16px' }}>
          <p style={{ color: 'var(--text-4)' }}>{t("The customer's cart is empty.")}</p>
        </section>
      </div>
    )
  }

  return (
    <div className="page waiter-cart">
      <div className="user-page-heading">
        <div>
          <p className="eyebrow">{t("Waiter workspace")}</p>
          <h1>{t("Customer's cart")}</h1>
          <p>{t("This is the customer's order. Review it, then send it to the system operator. The operator routes it to the kitchen or bar.")}</p>
        </div>
      </div>

      {error && (
        <div className="subscription-lock" style={{ padding: '12px', marginBottom: 16 }}>
          {t(error)}
        </div>
      )}

      <section className="section-card">
        <div className="section-title-row">
          <h2>{t("Customer's cart")}</h2>
          <span className="user-pending">{cartCount}{' '}{t("item(s)")}</span>
        </div>

        <div className={`waiter-table-picker${!table ? ' needs-choice' : ''}`}>
          <div className="waiter-table-picker-head">
            <span className="waiter-table-picker-title">{t("Order for table")} <span className="waiter-table-required">*</span></span>
            <span className={`waiter-table-picker-current${!table ? ' is-empty' : ''}`}>
              {!table ? t("Not selected") : table === WALK_IN ? t("Walk-in customer") : `${t("Table")} ${table}`}
            </span>
          </div>

          {!tablesLoaded ? (
            <p className="waiter-table-picker-hint">{t("Loading tables…")}</p>
          ) : tables.length > 0 ? (
            <>
              {!table && (
                <p className={`waiter-table-picker-hint${error ? ' is-error' : ''}`} role={error ? 'alert' : undefined}>
                  {error ? t("Select the table this order is for (or Walk-in) before placing it.") : t("Tap the table this order is for.")}
                </p>
              )}
              <div className="waiter-table-grid" role="radiogroup" aria-label={t("Choose a table")}>
                {tables.map((tb) => {
                  const value = String(tb.tableNumber)
                  const selected = table === value
                  return (
                    <button
                      key={tb.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => chooseTable(value)}
                      className={`waiter-table-chip${selected ? ' is-selected' : ''}`}
                    >
                      {value}
                    </button>
                  )
                })}
                <button
                  type="button"
                  role="radio"
                  aria-checked={table === WALK_IN}
                  onClick={() => chooseTable(WALK_IN)}
                  className={`waiter-table-chip is-walkin${table === WALK_IN ? ' is-selected' : ''}`}
                >
                  {t("Walk-in")}
                </button>
              </div>
            </>
          ) : branchHasTables ? (
            <>
              <p className="waiter-table-picker-hint">
                {t("You have no tables yet. Scan a table's QR code on My tables to take it, or ask a manager. You can still take a Walk-in order.")}
                {' '}<Link to="/waiter/tables">{t('Go to My tables')}</Link>
              </p>
              <div className="waiter-table-grid" role="radiogroup" aria-label={t("Choose a table")}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={table === WALK_IN}
                  onClick={() => chooseTable(WALK_IN)}
                  className={`waiter-table-chip is-walkin${table === WALK_IN ? ' is-selected' : ''}`}
                >
                  {t("Walk-in")}
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="waiter-table-picker-hint">{t("No tables are set up for this branch yet. Type the table number, or choose Walk-in.")}</p>
              <div className="waiter-table-manual-row">
                <input
                  type="text"
                  inputMode="numeric"
                  value={table === WALK_IN ? '' : table}
                  onChange={(e) => chooseTable(e.target.value.trim())}
                  placeholder={t("e.g. 5")}
                  aria-label={t("Table number")}
                  className="waiter-cart-table-input waiter-table-manual"
                />
                <button
                  type="button"
                  aria-pressed={table === WALK_IN}
                  onClick={() => chooseTable(WALK_IN)}
                  className={`waiter-table-chip is-walkin${table === WALK_IN ? ' is-selected' : ''}`}
                >
                  {t("Walk-in")}
                </button>
              </div>
            </>
          )}
        </div>

        <div className="waiter-cart-layout" style={{ display: 'flex', gap: 20, alignItems: 'flex-start' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="waiter-cart-table">
              <div style={{ display: 'flex', gap: 12, padding: 12, fontSize: 13, color: '#6c757d', background: 'white', borderRadius: 8, marginBottom: 8 }}>
                <div style={{ flex: 4 }}>{t("Item")}</div>
                <div style={{ flex: 2 }}>{t("Unit Price")}</div>
                <div style={{ width: 120, textAlign: 'center' }}>{t("Qty")}</div>
                <div style={{ width: 120, textAlign: 'right' }}>{t("Total")}</div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {cart.map((i) => (
                  <div key={i.productId} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12, background: 'white', borderRadius: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: 4, minWidth: 0 }}>
                      <div style={{ width: 50, height: 50, borderRadius: 8, overflow: 'hidden', flexShrink: 0 }}>
                        {i.imageUrl ? <img src={i.imageUrl} alt={i.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <div style={{ width: 50, height: 50, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, background: '#f0f0f0' }} />}
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700 }}>{i.name}</div>
                        <div style={{ color: '#6c757d', fontSize: 13 }}>{i.category || ''}</div>
                      </div>
                    </div>

                    <div style={{ flex: 2, alignSelf: 'center' }}>{money(i.price)}</div>

                    <div style={{ width: 120, textAlign: 'center' }}>
                      <button type="button" aria-label={t('Decrease quantity')} onClick={() => changeQty(i.productId, -1)} style={qtyBtn}>−</button>
                      <span style={{ margin: '0 8px', fontWeight: 700 }}>{i.quantity}</span>
                      <button type="button" aria-label={t('Increase quantity')} onClick={() => changeQty(i.productId, 1)} style={qtyBtn}>+</button>
                    </div>

                    <div style={{ width: 120, textAlign: 'right' }}>
                      <div style={{ fontWeight: 700, color: '#e63946' }}>{money(i.price * i.quantity)}</div>
                      <button type="button" aria-label={t('Remove item')} onClick={() => removeItem(i.productId)} style={{ background: 'none', border: 'none', color: '#dc3545', cursor: 'pointer', padding: 2 }}>✕</button>
                    </div>
                  </div>
                ))}
              </div>

              <div style={{ marginTop: 12 }}>
                <Row label={t("Total")} value={money(cartTotal)} strong />
              </div>
            </div>
          </div>

          <aside className="waiter-cart-aside" style={{ width: 320, background: 'white', borderRadius: 12, padding: 16 }}>
            <div style={{ fontWeight: 700, marginBottom: 12 }}>{t("Order Summary")}</div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', color: '#6c757d' }}><span>{t("Subtotal")}</span><span>{money(cartTotal)}</span></div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', color: '#6c757d' }}><span>{t("Discount")}</span><span>{money(0)}</span></div>
            <div style={{ height: 1, background: '#e9ecef', margin: '12px 0' }} />
            <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: 18 }}><span>{t("Total")}</span><span className="waiter-cart-total-mobile">{money(cartTotal)}</span></div>

            <div style={{ marginTop: 18, display: 'flex', gap: 12, flexDirection: 'column' }}>
              <button type="button" className="secondary-action" style={{ width: '100%' }} onClick={() => navigate('/waiter/new-order')}>{t("Add Items")}</button>
              <div className="waiter-checkout-actions" style={{ display: 'flex', gap: 12, marginTop: 8 }}>
                <button type="button" className="secondary-action" style={{ flex: 1 }} onClick={() => navigate('/waiter/new-order')}>{t("Back to menu")}</button>
                <button type="button" className="pay-action" style={{ flex: 2, padding: '12px' }} disabled={submitting} onClick={handleSubmit}>{submitting ? t("Placing order…") : t("Place Order")}</button>
              </div>
            </div>
          </aside>
        </div>

        
      </section>
    </div>
  )
}

function Row({ label, value, strong }) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        padding: '4px 0',
        fontWeight: strong ? 700 : 500,
        fontSize: strong ? 16 : 14,
      }}
    >
      <span>{label}</span>
      <span>{value}</span>
    </div>
  )
}

const qtyBtn = {
  width: 28,
  height: 28,
  borderRadius: 6,
  border: '1px solid var(--border)',
  background: 'white',
  cursor: 'pointer',
  fontSize: 16,
  lineHeight: 1,
}
