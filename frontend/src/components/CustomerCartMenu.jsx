import React, { useEffect, useMemo, useState } from 'react'
import { fetchMenu } from '../api/endpoints'
import { useCustomer } from '../context/CustomerContext'
import { usePreferences } from '../context/PreferencesContext'

const money = (value) => `${Number(value || 0).toLocaleString('en-RW')} RWF`

/**
 * The menu on the cart page: the customer adds items to the cart without leaving it.
 * Search, pick a category, then Add / − / +; the cart above updates at once.
 * Class names avoid "tab" / "filters" / "grid": phone styles restyle anything named so.
 */
export default function CustomerCartMenu({ id = 'cart-menu' }) {
  const { t } = usePreferences()
  const { cart, addToCart, updateQuantity, tableNumber, businessId, branchId } = useCustomer()
  const [menu, setMenu] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [category, setCategory] = useState('')
  const [search, setSearch] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let active = true
    setLoadError('')
    fetchMenu(tableNumber || '1', businessId || undefined, branchId || undefined)
      .then((data) => { if (active) setMenu(data) })
      .catch((err) => { if (active) setLoadError(err.response?.data?.error || err.message || 'Unable to load the menu.') })
    return () => { active = false }
  }, [tableNumber, businessId, branchId])

  useEffect(() => {
    if (!notice) return undefined
    const timer = window.setTimeout(() => setNotice(''), 2200)
    return () => window.clearTimeout(timer)
  }, [notice])

  // Categories by name (a name can come twice), each item once.
  const groups = useMemo(() => {
    const byName = new Map()
    const seen = new Set()
    for (const group of menu?.categories || []) {
      const name = String(group.name || '').trim() || t('Other')
      const key = name.toLowerCase()
      if (!byName.has(key)) byName.set(key, { name, items: [] })
      for (const item of group.items || []) {
        if (seen.has(item.id)) continue
        seen.add(item.id)
        byName.get(key).items.push({ ...item, category: name })
      }
    }
    return [...byName.values()].filter((group) => group.items.length > 0).sort((a, b) => a.name.localeCompare(b.name))
  }, [menu, t])

  const shown = useMemo(() => {
    const q = search.toLowerCase().trim()
    const items = groups.flatMap((group) => group.items)
    if (q) return items.filter((item) => String(item.name || '').toLowerCase().includes(q))
    if (category) return items.filter((item) => item.category === category)
    return items
  }, [groups, search, category])

  const inCart = (productId) => cart.find((item) => item.productId === productId)
  const add = (item) => {
    const existing = inCart(item.id)
    if (existing && existing.quantity >= Number(item.quantity)) {
      setNotice(`${t('No more')} ${item.name} ${t('available')}`)
      return
    }
    addToCart(item)
    setNotice(`${item.name} ${t('added to cart')}`)
  }

  return (
    <section id={id} className="cart-menu" aria-labelledby={`${id}-title`}>
      {notice && <div role="status" aria-live="polite" className="customer-cart-toast">{notice}</div>}
      <div className="cart-menu-head">
        <div>
          <h2 id={`${id}-title`}>{t('Add more from the menu')}</h2>
          <p>{t('Tap Add to put an item in your cart.')}</p>
        </div>
        <input
          type="search"
          className="cart-menu-search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('Search the menu')}
          aria-label={t('Search the menu')}
        />
      </div>

      {loadError ? (
        <p className="cart-menu-empty">{t('Unable to load the menu.')}</p>
      ) : !menu ? (
        <p className="cart-menu-empty">{t('Loading menu…')}</p>
      ) : (
        <>
          {!search && groups.length > 1 && (
            <div className="cart-menu-chips" role="group" aria-label={t('Categories')}>
              <button type="button" aria-pressed={!category} className={`cart-menu-chip${!category ? ' is-on' : ''}`} onClick={() => setCategory('')}>
                {t('All')}
              </button>
              {groups.map((group) => (
                <button
                  key={group.name}
                  type="button"
                  aria-pressed={category === group.name}
                  className={`cart-menu-chip${category === group.name ? ' is-on' : ''}`}
                  onClick={() => setCategory(group.name)}
                >
                  {group.name} <span className="cart-menu-chip-count">{group.items.length}</span>
                </button>
              ))}
            </div>
          )}

          {shown.length === 0 ? (
            <p className="cart-menu-empty">
              {search ? `${t('No items found matching')} "${search}"` : t('No items in this category.')}
            </p>
          ) : (
            <ul className="cart-menu-items">
              {shown.map((item) => {
                const line = inCart(item.id)
                const soldOut = Number(item.quantity) <= 0
                return (
                  <li key={item.id} className={`cart-menu-item${line ? ' is-in-cart' : ''}`}>
                    <div className="cart-menu-photo">
                      {item.imageUrl
                        ? <img src={item.imageUrl} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none' }} />
                        : <span>{t('No image')}</span>}
                    </div>
                    <div className="cart-menu-info">
                      <strong>{item.name}</strong>
                      <span className="cart-menu-price">{money(item.price)}</span>
                    </div>
                    {soldOut ? (
                      <span className="cart-menu-soldout">{t('Sold out')}</span>
                    ) : line ? (
                      <div className="cart-menu-qty">
                        <button type="button" aria-label={`${t('Remove one')} ${item.name}`} onClick={() => updateQuantity(item.id, line.quantity - 1)}>−</button>
                        <span>{line.quantity}</span>
                        <button type="button" aria-label={`${t('Add one')} ${item.name}`} onClick={() => add(item)}>+</button>
                      </div>
                    ) : (
                      <button type="button" className="cart-menu-add" onClick={() => add(item)}>{t('Add')}</button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
