import test from 'node:test'
import assert from 'node:assert/strict'
import { mapWork, prepStationFor, prepStationsOf } from '../services/orderWork.js'
import { needsWaiterConfirmation } from '../services/paymentService.js'
import { mapOrder } from '../routes/helpers.js'

test('an order is prepared at the stations its items need', () => {
  assert.deepEqual(prepStationsOf({ station: 'kitchen' }), ['kitchen'])
  assert.deepEqual(prepStationsOf({ station: 'bar' }), ['bar'])
  assert.deepEqual(prepStationsOf({ station: 'both' }), ['kitchen', 'bar'])
  assert.deepEqual(prepStationsOf({ station: null }), ['kitchen'])
})

test('a start / ready press is recorded for the right station', () => {
  // One station: always that station, whoever presses.
  assert.equal(prepStationFor({ station: 'bar' }, { user: { role: 'kitchen' }, body: { station: 'kitchen' } }), 'bar')
  // Both stations: the screen says which part, else the worker's role, else the address used.
  assert.equal(prepStationFor({ station: 'both' }, { body: { station: 'bar' }, user: { role: 'owner' } }), 'bar')
  assert.equal(prepStationFor({ station: 'both' }, { body: {}, query: {}, user: { role: 'bar' } }), 'bar')
  assert.equal(prepStationFor({ station: 'both' }, { body: {}, query: {}, user: { role: 'manager' }, baseUrl: '/api/bar' }), 'bar')
  assert.equal(prepStationFor({ station: 'both' }, { body: {}, query: {}, user: { role: 'manager' }, baseUrl: '/api/kitchen' }), 'kitchen')
})

test('only QR orders at a table that is set up wait for the waiter\'s scan', () => {
  assert.equal(needsWaiterConfirmation({ source: 'qr', table_number: '5', table_registered: true }), true)
  assert.equal(needsWaiterConfirmation({ order_source: 'qr', table_number: '5', table_registered: true }), true)
  // A table number nobody added as a table has no waiter to scan it.
  assert.equal(needsWaiterConfirmation({ source: 'qr', table_number: '89', table_registered: false }), false)
  assert.equal(needsWaiterConfirmation({ source: 'qr', table_number: '5' }), false)
  assert.equal(needsWaiterConfirmation({ source: 'qr', table_number: null, table_registered: true }), false)
  assert.equal(needsWaiterConfirmation({ source: 'waiter', table_number: '5', table_registered: true }), false)
})

test('work entries come back with ISO times, and orders carry them', () => {
  const work = mapWork([
    { id: 'w1', station: 'kitchen', stage: 'preparing', userId: 'u1', userName: 'Havuga', userRole: 'kitchen', startedAt: '2026-12-08T08:00:00+02:00', endedAt: null, note: null },
  ])
  assert.deepEqual(work, [{
    id: 'w1', station: 'kitchen', stage: 'preparing', userId: 'u1', userName: 'Havuga', userRole: 'kitchen',
    startedAt: '2026-12-08T06:00:00.000Z', endedAt: null, note: '',
  }])
  assert.deepEqual(mapWork(undefined), [])

  const order = mapOrder({ id: 'o1', created_at: '2026-12-08T06:00:00Z', source: 'qr', table_number: 5, work: [] })
  assert.equal(order.arrivedAt, '2026-12-08T06:00:00.000Z')
  assert.deepEqual(order.work, [])
})
