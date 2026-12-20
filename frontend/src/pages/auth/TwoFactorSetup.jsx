import React, { useEffect, useState } from 'react'
import * as api from '../../api/endpoints'
import { usePreferences } from '../../context/PreferencesContext'

export default function TwoFactorSetup() {
  const { t } = usePreferences()
  // Two-step sign-in for this business. Codes are emailed (SMS and authenticator apps are not
  // available), and the setting only ever applies to the signed-in person's own business.
  const [settings, setSettings] = useState({ isEnabled: false, method: 'email', scope: 'business' })
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')

  const load = async () => {
    try {
      const data = await api.getTwoFactorSettings()
      setSettings({ isEnabled: data.isEnabled || false, method: 'email', scope: 'business' })
    } catch (err) {
      console.error(err)
    }
  }

  useEffect(() => {
    load()
  }, [])

  const handleSave = async (e) => {
    e.preventDefault()
    setSaving(true)
    setMessage('')
    try {
      const payload = { isEnabled: settings.isEnabled, method: 'email', scope: 'business' }
      const data = await api.updateTwoFactorSettings(payload)
      setSettings((prev) => ({ ...prev, ...data }))
      setMessage(t('Two-factor authentication settings saved.'))
    } catch (err) {
      setMessage(err.message || t('Failed to save settings.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="page">
      <div className="user-page-heading">
        <div>
          <h1>{t('Two-Factor Authentication')}</h1>
          <p>{t('Enable 2FA to add an extra layer of security.')}</p>
        </div>
      </div>
      {message && <div className={settings.isEnabled ? 'success-box' : 'error-box'}>{message}</div>}
      <section className="user-section">
        <form onSubmit={handleSave}>
          <label>
            {t('Enable 2FA')}
            <input
              type="checkbox"
              checked={settings.isEnabled}
              onChange={(e) => setSettings({ ...settings, isEnabled: e.target.checked })}
            />
          </label>
          {settings.isEnabled && (
            <p className="text-sm">{t('A 6-digit code is sent by email at each sign-in.')}</p>
          )}
          <button type="submit" className="pay-action" disabled={saving}>
            {saving ? t('Saving...') : t('Save Settings')}
          </button>
        </form>
      </section>
    </div>
  )
}
