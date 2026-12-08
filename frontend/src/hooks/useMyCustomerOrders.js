import { useCallback, useEffect, useState } from 'react'
import { fetchMyCustomerOrders } from '../api/endpoints'
import { getTrackedOrderIds, untrackCustomerOrders } from '../utils/customerOrderTracker'

/**
 * Live status of the orders this device placed for `businessId`: `orders` are unpaid, or
 * paid but not yet confirmed by the table's waiter; `confirmed` were just confirmed.
 * Cancelled and older confirmed orders are dropped from the device automatically.
 */
export default function useMyCustomerOrders(businessId, { pollMs = 5000 } = {}) {
  const [orders, setOrders] = useState([])
  // Paid orders the table's waiter confirmed in the last minutes (shown, then dropped).
  const [confirmed, setConfirmed] = useState([])
  const [loaded, setLoaded] = useState(false)

  const refresh = useCallback(async () => {
    const ids = getTrackedOrderIds(businessId)
    if (!businessId || !ids.length) {
      setOrders([])
      setConfirmed([])
      setLoaded(true)
      return []
    }
    try {
      const { active = [], confirmed: done = [], closed = [] } = await fetchMyCustomerOrders(ids, businessId)
      untrackCustomerOrders(closed)
      setOrders(active)
      setConfirmed(done)
      return active
    } catch {
      return null // keep last known list on network errors
    } finally {
      setLoaded(true)
    }
  }, [businessId])

  useEffect(() => {
    setLoaded(false)
    refresh()
    if (!pollMs) return undefined
    const interval = window.setInterval(refresh, pollMs)
    return () => window.clearInterval(interval)
  }, [refresh, pollMs])

  return { orders, confirmed, loaded, refresh }
}
