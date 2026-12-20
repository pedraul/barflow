import React from 'react'
import { Check } from 'lucide-react'
import { usePreferences } from '../context/PreferencesContext'
import './ChosenPaymentMethod.css'

/**
 * The payment step once a method is chosen: only that method stays (with "Change" to pick
 * another), then the phone number field when the method needs one, then the page's buttons
 * (Send / Pay) — one column, all the same width. Used by the customer payment page, the
 * waiter checkout and the owner's subscription payment.
 *
 * `phone`: { label, value, onChange(value), placeholder } or null (cash, QR).
 */
export default function ChosenPaymentMethod({ name, hint, mark = null, onChange, phone = null, error = null, children }) {
  const { t } = usePreferences()
  return (
    <div className="pay-chosen">
      <div className="pay-chosen-title">{t('Payment method')}</div>
      <div className="pay-chosen-card">
        {mark}
        <span className="pay-chosen-text">
          <b>{name}</b>
          {hint && <small>{hint}</small>}
        </span>
        <Check className="pay-chosen-check" size={20} strokeWidth={3} aria-hidden="true" />
        {onChange && (
          <button type="button" className="pay-chosen-change" onClick={onChange}>{t('Change')}</button>
        )}
      </div>

      {phone && (
        <label className="pay-chosen-field">
          <span>{phone.label}</span>
          <input
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={phone.value}
            onChange={(event) => phone.onChange(event.target.value)}
            placeholder={phone.placeholder}
            autoFocus
          />
        </label>
      )}

      {error && <div className="pay-chosen-error" role="alert">{error}</div>}

      <div className="pay-chosen-actions">{children}</div>
    </div>
  )
}
