import React from 'react'
import OrderTicket from './OrderTicket'

/**
 * A customer's order: table, number, time, total, progress (Received → Served), the items and
 * the waiter — the shared order ticket without the staff-only parts. Used on "My orders", on the
 * payment page while the customer waits for the waiter to confirm the payment, and on the
 * receipt page. `children` go at the bottom (payment state, buttons).
 */
export default function CustomerOrderSummary({ order, children }) {
  return (
    <OrderTicket order={order} variant="customer" footer={false}>
      {children}
    </OrderTicket>
  )
}
