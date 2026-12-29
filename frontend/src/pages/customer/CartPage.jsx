import { usePreferences } from '../../context/PreferencesContext'
import OrderTicket from '../../components/OrderTicket'
import React, { useEffect, useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { useCustomer } from '../../context/CustomerContext'
import { fetchOrdersByTable, addItemsToCustomerOrder } from '../../api/endpoints'
import CustomerAddItemsModal from '../../components/CustomerAddItemsModal'

export default function CartPage() {
  const { t } = usePreferences()
  const navigate = useNavigate()
  // Opened from the menu: start at the top of the cart, not where the menu was scrolled.
  useEffect(() => { window.scrollTo(0, 0) }, [])
  const location = useLocation()
  const {
    cart, updateQuantity, removeFromCart, getCartTotal, placeOrder,
    currentOrder, deferredOrder, setCurrentOrder,
    setDeferredOrder, resetSession, tableNumber, businessId, branchId
  } = useCustomer()
  const [ordering, setOrdering] = useState(false)
  const [error, setError] = useState(null)
  const [addItemsOrder, setAddItemsOrder] = useState(null)
  const [reloading, setReloading] = useState(false)

  const navOrder = location.state?.order
  const menuQuery = new URLSearchParams({ table: String(tableNumber || '1') })
  if (businessId) menuQuery.set('businessId', businessId)
  if (branchId) menuQuery.set('branchId', branchId)
  // browse=1: open the menu itself (with open orders, a table link would land on My orders).
  menuQuery.set('browse', '1')
  const menuPath = `/menu?${menuQuery.toString()}`

  const reloadOrder = async (orderId) => {
    setReloading(true)
    try {
      const data = await fetchOrdersByTable(tableNumber, businessId, branchId)
      const updated = data.orders.find((o) => o.orderId === orderId)
      if (updated) {
        const mapped = {
          id: updated.orderId,
          orderId: updated.orderId,
          orderNumber: updated.orderNumber,
          tableNumber: updated.tableNumber,
          total: updated.total,
          orderType: updated.orderType,
          items: updated.items,
          status: updated.status,
        }
        if (currentOrder?.orderId === orderId) {
          setCurrentOrder(mapped)
        } else if (deferredOrder?.orderId === orderId) {
          setDeferredOrder(mapped)
        }
      }
    } catch (e) {
      console.error(e)
    } finally {
      setReloading(false)
    }
  }

  // If order was already placed, show order confirmation
  const displayOrder = currentOrder || deferredOrder || navOrder
  if (displayOrder) {
    const order = displayOrder
    const destinationLabel = order.orderType === 'drinks' ? 'Bar' : 'Kitchen'
    return (
      <div className="customer-cart-page" style={styles.container}>
        <div className="customer-order-confirmation" style={styles.successContainer}>
          <h1 className="customer-order-confirmation-title" style={styles.successTitle}>
            {currentOrder ? t("Order Placed!") : 'Order Sent to ' + destinationLabel + '!'}
          </h1>
          <p className="customer-order-confirmation-subtitle" style={styles.successSubtitle}>{t("Your order has been sent to the")}{destinationLabel.toLowerCase()}.
          </p>
          <div className="customer-order-ticket" style={{ width: '100%', margin: '16px auto', maxWidth: 460, textAlign: 'left' }}>
            <OrderTicket
              order={{ ...order, status: order.status || 'Open' }}
              variant="customer"
              footer={false}
              details={order.orderType ? [{ label: t("Order type"), value: t(order.orderType) }] : []}
            />
          </div>
          {currentOrder ? (
            <>
              <p className="customer-order-help" style={styles.helpText}>{t("When your order is ready, scan the QR code again to proceed to payment.")}</p>
              <button
                className="customer-order-action customer-order-add-more"
                style={{ ...styles.primaryBtn, backgroundColor: '#0d6efd' }}
                onClick={() => setAddItemsOrder(order)}
                disabled={reloading}
              >
                {reloading ? t("Loading...") : t("Add More Items")}
              </button>
              <button
                className="customer-order-action customer-order-pay"
                style={styles.primaryBtn}
                onClick={() => navigate('/payment', { state: { order } })}
              >{t("Proceed to Payment")}</button>
            </>
          ) : (
            <>
              <p className="customer-order-help" style={styles.helpText}>{t("Enjoy your meal! You can pay later by scanning the QR code or asking your waiter.")}</p>
              <button
                className="customer-order-action customer-order-add-more"
                style={{ ...styles.primaryBtn, backgroundColor: '#0d6efd' }}
                onClick={() => setAddItemsOrder(order)}
                disabled={reloading}
              >
                {reloading ? t("Loading...") : t("Add More Items")}
              </button>
              <button
                className="customer-order-action customer-order-pay"
                style={styles.primaryBtn}
                onClick={() => navigate('/payment', { state: { order } })}
              >{t("Proceed to Payment")}</button>
            </>
          )}
          <button
            className="customer-order-action customer-order-back"
            style={styles.secondaryBtn}
            onClick={() => { resetSession(); navigate(menuPath) }}
          >{t("Back to Menu")}</button>
        </div>

        {addItemsOrder && (
          <CustomerAddItemsModal
            order={addItemsOrder}
            onClose={() => setAddItemsOrder(null)}
            onSuccess={() => {
              setAddItemsOrder(null)
              reloadOrder(addItemsOrder.id)
            }}
          />
        )}
      </div>
    )
  }

  const handlePlaceOrder = async () => {
    setOrdering(true)
    setError(null)
    try {
      const order = await placeOrder()
      // Success state handled by currentOrder above
    } catch (err) {
      setError(err.message)
      setOrdering(false)
    }
  }

  // The cart shows only what is in it: the items, the total, "Add items" (back to the menu) and
  // "Place order". (The unused "Special instructions" box and "Pay after service", which placed
  // the same order as "Place order", are gone; paying later is offered after the order is placed.)
  const showMenu = () => navigate(menuPath)

  // The top bar (app and website) already has Back and the page title: no header of its own here.
  return (
    <div className="customer-cart-page" style={styles.container}>
      {cart.length === 0 ? (
        <div className="customer-cart-empty">
          <h2>{t("Your Cart is Empty")}</h2>
          <p>{t("Go back to the menu to add items.")}</p>
          <button style={{ ...styles.primaryBtn, padding: '10px 16px', marginTop: 12 }} onClick={showMenu}>{t("Back to menu")}</button>
        </div>
      ) : (
        <section className="section-card wc-card">
          <ul className="wc-items">
            {cart.map((item) => (
              <li key={item.productId} className="wc-item">
                <div className="wc-thumb">{item.imageUrl ? <img src={item.imageUrl} alt="" /> : null}</div>
                <div className="wc-info">
                  <strong>{item.name}</strong>
                  <span>{formatCurrency(item.price)}</span>
                </div>
                <div className="wc-qty">
                  <button type="button" aria-label={t('Decrease quantity')} onClick={() => updateQuantity(item.productId, item.quantity - 1)}>−</button>
                  <span>{item.quantity}</span>
                  <button type="button" aria-label={t('Increase quantity')} onClick={() => updateQuantity(item.productId, item.quantity + 1)}>+</button>
                </div>
                <strong className="wc-line">{formatCurrency(item.price * item.quantity)}</strong>
                <button type="button" className="wc-remove" aria-label={t('Remove item')} onClick={() => removeFromCart(item.productId)}>✕</button>
              </li>
            ))}
          </ul>

          <div className="wc-total">
            <span>{t("Total")}</span>
            <strong>{formatCurrency(getCartTotal())}</strong>
          </div>

          {error && <p className="error-box" role="alert">{t(error)}</p>}

          <div className="wc-actions">
            <button type="button" className="secondary-action" onClick={showMenu}>{t("Add Items")}</button>
            <button type="button" className="pay-action" onClick={handlePlaceOrder} disabled={ordering}>
              {ordering ? t("Placing Order...") : t("Place Order")}
            </button>
          </div>
        </section>
      )}
    </div>
  )
}

function formatCurrency(amount) {
  return 'RWF ' + Number(amount).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })
}

const styles = {
  container: {
    maxWidth: '480px',
    margin: '0 auto',
    padding: '16px',
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    backgroundColor: '#f8f9fa',
    minHeight: '100vh',
  },
  primaryBtn: {
    padding: '12px 32px',
    backgroundColor: '#e63946',
    color: 'white',
    border: 'none',
    borderRadius: '8px',
    fontSize: '16px',
    fontWeight: '600',
    cursor: 'pointer',
  },
  secondaryBtn: {
    padding: '12px 32px',
    backgroundColor: 'transparent',
    color: '#e63946',
    border: '2px solid #e63946',
    borderRadius: '8px',
    fontSize: '16px',
    fontWeight: '600',
    cursor: 'pointer',
    marginTop: '12px',
  },
  successContainer: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: '60vh',
    textAlign: 'center',
  },
  successTitle: {
    fontSize: '24px',
    fontWeight: '700',
    color: '#2d6a4f',
    margin: '0 0 8px 0',
  },
  successSubtitle: {
    color: '#6c757d',
    margin: '0 0 20px 0',
    fontSize: '16px',
  },
  helpText: {
    color: '#6c757d',
    fontSize: '14px',
    margin: '0 0 20px 0',
    fontStyle: 'italic',
  },
}
