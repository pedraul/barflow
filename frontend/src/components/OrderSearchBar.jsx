import React from 'react'
import { Search, X } from 'lucide-react'
import { usePreferences } from '../context/PreferencesContext'

/**
 * The search bar above every list of orders. Filtering uses utils/orderSearch.js, so the same
 * words find the same orders on every screen. `shown` / `total`: how many orders match, shown
 * while a search is typed.
 */
export default function OrderSearchBar({ value, onChange, shown, total, placeholder, className = '' }) {
  const { t } = usePreferences()
  const searching = String(value || '').trim() !== ''
  return (
    <div className={`order-search ${className}`.trim()} role="search">
      <label className="order-search-field">
        <Search className="order-search-icon" size={18} aria-hidden="true" />
        <input
          type="search"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder || t('Search order #, table, name, item')}
          aria-label={t('Search orders')}
          enterKeyHint="search"
          autoComplete="off"
        />
        {searching && (
          <button type="button" className="order-search-clear" onClick={() => onChange('')} aria-label={t('Clear search')}>
            <X size={16} aria-hidden="true" />
          </button>
        )}
      </label>
      {searching && shown != null && total != null && (
        <span className="order-search-count" aria-live="polite">
          {shown} {t('of')} {total} {t('orders')}
        </span>
      )}
    </div>
  )
}
