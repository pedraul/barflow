import { useSyncExternalStore } from 'react'
import { formatTimer, toTime } from '../utils/orderWork'

// One shared clock for every running timer on screen (hh:mm:ss on order tickets).
// Only these small texts update each second: the tickets and pages around them stay still.
// (Pages used to tick every second themselves, which redrew every ticket in full each second:
// on a kitchen board with 11 orders that was about two thirds of the phone's work.)

let current = Date.now()
const listeners = new Set()
let interval = null

function subscribe(listener) {
  listeners.add(listener)
  if (!interval) {
    current = Date.now()
    interval = window.setInterval(() => {
      current = Date.now()
      listeners.forEach((notify) => notify())
    }, 1000)
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      window.clearInterval(interval)
      interval = null
    }
  }
}

const snapshot = () => current

/** Time passed since `from` (a date, ISO text or milliseconds), counting live: "01:02:03". */
export default function LiveTimer({ from }) {
  const now = useSyncExternalStore(subscribe, snapshot, snapshot)
  const start = typeof from === 'number' ? from : toTime(from)
  return start == null ? '—' : formatTimer(now - start)
}
