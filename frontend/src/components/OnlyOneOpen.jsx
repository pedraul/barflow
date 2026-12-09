import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigationType } from 'react-router-dom'

/**
 * "Show only what is tapped", everywhere (app and website):
 *  - opening a section (History, logs, a row's details, a receipt…) closes every other open
 *    section on screen, except the ones it sits inside;
 *  - following a link or tab closes every open section, and a new page starts at its top.
 * Menus (drawers) close on navigation in their own layouts.
 */

const SECTION_OPENED = 'barflow:section-opened'

/** Close every open section except `keep` and the sections that contain it (none: close all). */
export function closeOtherSections(keep = null) {
  window.dispatchEvent(new CustomEvent(SECTION_OPENED, { detail: keep }))
}

/**
 * Like useState for a section's open state, but only one section is open at a time.
 * `initial` is a boolean (one section) or an id (a list where one row is open: `null` = none).
 * Put the returned ref on the section's outer element (for a list, the list itself), so things
 * opened inside it don't close it. `enabled: false` = always shown, never closed by others.
 * Returns [value, setValue, ref].
 */
export function useOnlyOneOpen(initial = false, { enabled = true } = {}) {
  const closed = typeof initial === 'boolean' ? false : null
  const [value, setValueState] = useState(initial)
  const ref = useRef(null)
  const valueRef = useRef(value)
  valueRef.current = value

  useEffect(() => {
    if (!enabled) return undefined
    const onOpened = (event) => {
      const keep = event.detail
      if (keep && ref.current && ref.current.contains(keep)) return
      if (valueRef.current === closed) return
      valueRef.current = closed
      setValueState(closed)
    }
    window.addEventListener(SECTION_OPENED, onOpened)
    return () => window.removeEventListener(SECTION_OPENED, onOpened)
  }, [enabled, closed])

  const setValue = useCallback((next) => {
    const resolved = typeof next === 'function' ? next(valueRef.current) : next
    if (enabled && resolved && resolved !== valueRef.current) closeOtherSections(ref.current)
    valueRef.current = resolved
    setValueState(resolved)
  }, [enabled])

  return [value, setValue, ref]
}

/**
 * For a section whose open state lives elsewhere (e.g. in the page address): `close` is called
 * when another section opens outside `ref`. When closing changes the address, navigate with
 * `{ state: KEEP_OPEN }` so the section that just opened stays open.
 */
export function useCloseWhenAnotherOpens(ref, open, close) {
  const latest = useRef({ open, close })
  latest.current = { open, close }
  useEffect(() => {
    const onOpened = (event) => {
      const opener = event.detail
      // Following a link (no opener) is handled by the address itself.
      if (!opener || !latest.current.open) return
      if (ref.current && ref.current.contains(opener)) return
      latest.current.close()
    }
    window.addEventListener(SECTION_OPENED, onOpened)
    return () => window.removeEventListener(SECTION_OPENED, onOpened)
  }, [ref])
}

/** Navigation state for an address change that must not collapse what is open. */
export const KEEP_OPEN = { keepOpen: true }

function scrollPageToTop() {
  window.scrollTo(0, 0)
  // Pages that scroll inside their own box instead of the window.
  document.querySelectorAll('main, .app-content, .operator-content, .owner-content').forEach((el) => {
    if (el.scrollTop) el.scrollTop = 0
  })
}

/** Mounted once inside the router: collapses everything when a link or tab is followed. */
export function CollapseOnNavigation() {
  const location = useLocation()
  const navigationType = useNavigationType()
  const previous = useRef(location)

  useEffect(() => {
    const before = previous.current
    if (before.key === location.key) return
    previous.current = location
    if (location.state?.keepOpen) return
    closeOtherSections(null)
    // A new page (or tapping the page you are on) starts at the top. Changing only the
    // address's options (a filter, a view switch) keeps the place; Back keeps the browser's.
    const samePage = before.pathname === location.pathname
    const sameAddress = samePage && before.search === location.search
    if (navigationType !== 'POP' && !location.hash && (!samePage || sameAddress)) scrollPageToTop()
  }, [location, navigationType])

  // Native <details> sections follow the same rule.
  useEffect(() => {
    const closeDetails = (event) => {
      const keep = event.detail
      document.querySelectorAll('details[open]').forEach((details) => {
        if (!keep || !details.contains(keep)) details.open = false
      })
    }
    const onToggle = (event) => {
      if (event.target instanceof HTMLDetailsElement && event.target.open) closeOtherSections(event.target)
    }
    window.addEventListener(SECTION_OPENED, closeDetails)
    document.addEventListener('toggle', onToggle, true)
    return () => {
      window.removeEventListener(SECTION_OPENED, closeDetails)
      document.removeEventListener('toggle', onToggle, true)
    }
  }, [])

  return null
}
