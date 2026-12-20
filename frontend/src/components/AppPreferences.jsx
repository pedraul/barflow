import React from 'react'
import { Moon, Sun } from 'lucide-react'
import { LANGUAGES, usePreferences } from '../context/PreferencesContext'

/** Language and light/dark switch. `inline`: shown inside the top bar or the phone menu instead of floating. */
export default function AppPreferences({ inline = false }) {
  const { theme, setTheme, language, setLanguage, t } = usePreferences()
  const dark = theme === 'dark'

  return (
    <aside className={`app-preferences${inline ? ' app-preferences--inline' : ''}`} aria-label={t('Appearance and language')}>
      <label className="app-preferences-language">
        <span className="sr-only">{t('Language')}</span>
        <select
          value={language}
          onChange={(event) => setLanguage(event.target.value)}
          aria-label={t('Language')}
          title={t('Language')}
        >
          {LANGUAGES.map((item) => <option key={item.code} value={item.code}>{item.label}</option>)}
        </select>
      </label>
      <button
        type="button"
        className="app-preferences-theme"
        onClick={() => setTheme(dark ? 'light' : 'dark')}
        aria-label={t(dark ? 'Light mode' : 'Dark mode')}
        aria-pressed={dark}
        title={t(dark ? 'Light mode' : 'Dark mode')}
      >
        {dark ? <Sun size={18} strokeWidth={2.2} aria-hidden="true" /> : <Moon size={18} strokeWidth={2.2} aria-hidden="true" />}
        <span className="sr-only">{t(dark ? 'Light mode' : 'Dark mode')}</span>
      </button>
    </aside>
  )
}
