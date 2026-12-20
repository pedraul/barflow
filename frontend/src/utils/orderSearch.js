import { getOrderLocation } from './orderDisplay'

// One search rule for every list of orders (components/OrderSearchBar.jsx).
// Every word typed must appear somewhere in the order: its number (with or without the leading
// zeros), table, waiter, customer name or phone, items, status, channel (QR / waiter),
// station, who worked on it, branch, payment method or total.

const orderNumberText = (n) => (n == null || n === '' ? '' : `${String(n).padStart(3, '0')} ${n} #${String(n).padStart(3, '0')}`)

function searchText(order) {
  if (!order) return ''
  return [
    orderNumberText(order.orderNumber ?? order.order_number),
    getOrderLocation(order),
    order.tableNumber != null ? `table ${order.tableNumber}` : '',
    order.tableName, order.customer, order.customerName, order.customerPhone,
    order.waiterName, order.branchName, order.status, order.station, order.paymentMethod,
    order.source === 'qr' ? 'qr customer' : order.source === 'waiter' ? 'waiter' : order.source,
    order.total != null ? String(order.total) : '',
    ...(order.items || []).map((item) => item?.name),
    ...(order.work || []).map((entry) => entry?.userName),
  ].filter(Boolean).join(' ').toLowerCase()
}

/** True when every word of `query` is found in the order (an empty query matches all). */
export function matchesOrderSearch(order, query) {
  const words = String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const text = searchText(order)
  return words.every((word) => text.includes(word.replace(/^#/, '')))
}

/** The orders that match `query`. */
export function filterOrdersBySearch(orders, query) {
  if (!String(query || '').trim()) return orders || []
  return (orders || []).filter((order) => matchesOrderSearch(order, query))
}
