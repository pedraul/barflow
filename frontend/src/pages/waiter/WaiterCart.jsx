import { usePreferences } from '../../context/PreferencesContext'
import React, { useEffect, useState, useMemo } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { createWaiterOrder, fetchMyTables } from '../../api/endpoints'
import Modal from '../../components/Modal'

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

// The waiter's cart shows only what is in it: the items, the total, "Add items" and "Place order".
// "Place order" opens a pop-up with the table the order is for (already chosen if the waiter
// started from a table), and the order is sent from there.
export default function WaiterCart() {
  const { t } = usePreferences()
  const navigate = useNavigate()
  const { user } = useAuth()
  const [cart, setCart] = useState([])
  const [cartLoaded, setCartLoaded] = useState(false)
  const [table, setTable] = useState('')
  const [askTable, setAskTable] = useState(false)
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
        setCartLoaded(true)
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
    setCartLoaded(true)
  }, [user?.businessId])

  // Changes made here (quantities, removed items) are kept when the waiter goes back to the menu.
  useEffect(() => {
    if (!cartLoaded) return
    try {
      if (cart.length) sessionStorage.setItem('waiter_cart', JSON.stringify(cart))
      else sessionStorage.removeItem('waiter_cart')
    } catch { /* storage unavailable */ }
  }, [cart, cartLoaded])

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
      setAskTable(true)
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
      <div className="page waiter-cart wc-page">
        <section className="section-card wc-card wc-empty">
          <p>{t("The customer's cart is empty.")}</p>
          <button type="button" className="pay-action" onClick={() => navigate('/waiter/new-order')}>{t("Add Items")}</button>
        </section>
      </div>
    )
  }

  const tableChip = (value, label, extraClass = '') => (
    <button
      key={value}
      type="button"
      role="radio"
      aria-checked={table === value}
      onClick={() => chooseTable(value)}
      className={`waiter-table-chip${extraClass}${table === value ? ' is-selected' : ''}`}
    >
      {label}
    </button>
  )

  return (
    <div className="page waiter-cart wc-page">
      <section className="section-card wc-card">
        <div className="wc-head">
          <h1>{t("Cart")}</h1>
          <span className="wc-count">{cartCount} {t("item(s)")}</span>
        </div>

        {error && !askTable && <p className="error-box" role="alert">{t(error)}</p>}

        <ul className="wc-items">
          {cart.map((i) => (
            <li key={i.productId} className="wc-item">
              <div className="wc-thumb">{i.imageUrl ? <img src={i.imageUrl} alt="" /> : null}</div>
              <div className="wc-info">
                <strong>{i.name}</strong>
                <span>{money(i.price)}</span>
              </div>
              <div className="wc-qty">
                <button type="button" aria-label={t('Decrease quantity')} onClick={() => changeQty(i.productId, -1)}>−</button>
                <span>{i.quantity}</span>
                <button type="button" aria-label={t('Increase quantity')} onClick={() => changeQty(i.productId, 1)}>+</button>
              </div>
              <strong className="wc-line">{money(i.price * i.quantity)}</strong>
              <button type="button" className="wc-remove" aria-label={t('Remove item')} onClick={() => removeItem(i.productId)}>✕</button>
            </li>
          ))}
        </ul>

        <div className="wc-total">
          <span>{t("Total")}</span>
          <strong>{money(cartTotal)}</strong>
        </div>

        <div className="wc-actions">
          <button type="button" className="secondary-action" onClick={() => navigate('/waiter/new-order')}>{t("Add Items")}</button>
          {/* Always asks (or shows) the table first, so the waiter sees where the order goes. */}
          <button type="button" className="pay-action" disabled={submitting} onClick={() => { setError(null); setAskTable(true) }}>{t("Place Order")}</button>
        </div>
      </section>

      {askTable && (
        <Modal title="Which table is this order for?" onClose={() => { if (!submitting) setAskTable(false) }}>
          <div className="wc-table-choice">
            {!tablesLoaded ? (
              <p className="waiter-table-picker-hint">{t("Loading tables…")}</p>
            ) : tables.length > 0 ? (
              <div className="waiter-table-grid" role="radiogroup" aria-label={t("Choose a table")}>
                {tables.map((tb) => tableChip(String(tb.tableNumber), String(tb.tableNumber)))}
                {tableChip(WALK_IN, t("Walk-in"), ' is-walkin')}
              </div>
            ) : branchHasTables ? (
              <>
                <p className="waiter-table-picker-hint">
                  {t("You have no tables yet. Scan a table's QR code on My tables to take it, or ask a manager. You can still take a Walk-in order.")}
                  {' '}<Link to="/waiter/tables">{t('Go to My tables')}</Link>
                </p>
                <div className="waiter-table-grid" role="radiogroup" aria-label={t("Choose a table")}>
                  {tableChip(WALK_IN, t("Walk-in"), ' is-walkin')}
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
            {error && <p className="error-box" role="alert">{t(error)}</p>}
          </div>
          <div className="wc-actions">
            <button type="button" className="secondary-action" disabled={submitting} onClick={() => setAskTable(false)}>{t("Cancel")}</button>
            <button type="button" className="pay-action" disabled={!table || submitting} onClick={handleSubmit}>{submitting ? t("Placing order…") : t("Place Order")}</button>
          </div>
        </Modal>
      )}
    </div>
  )
}
