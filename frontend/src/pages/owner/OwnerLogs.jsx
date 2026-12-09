import React from 'react'
import { useSearchParams } from 'react-router-dom'
import { ClipboardList, History } from 'lucide-react'
import { usePreferences } from '../../context/PreferencesContext'
import WorkLogs from './WorkLogs'
import ActivityLogPage from '../shared/ActivityLogPage'

const VIEWS = [
  {
    key: 'work',
    label: 'Work logs',
    icon: ClipboardList,
    about: 'Who worked on which order, at which stage, when and for how long: kitchen and bar preparation, waiters taking, delivering and confirming payment.',
  },
  {
    key: 'activity',
    label: 'Activity log',
    icon: History,
    about: 'Every action done in the business: who did it, what they did and when. Updates automatically.',
  },
]

/**
 * Owner: one Logs page with a switch between the work logs (who worked on which order, and for
 * how long) and the activity log (every action in the business). The chosen view is kept in the
 * address (?view=activity), so refreshing or coming back keeps it.
 */
export default function OwnerLogs() {
  const { t } = usePreferences()
  const [params, setParams] = useSearchParams()
  const view = VIEWS.find((v) => v.key === params.get('view')) || VIEWS[0]

  // Switching views replaces the address, so Back leaves the page instead of flipping views.
  const choose = (key) => setParams(key === VIEWS[0].key ? {} : { view: key }, { replace: true })

  return (
    // minmax(0, 1fr): the wide tables scroll inside their box instead of widening the page.
    <div className="page logs-page" style={{ gridTemplateColumns: 'minmax(0, 1fr)', minWidth: 0 }}>
      <div className="user-page-heading">
        <div>
          <p className="eyebrow">{t('Reports & Logs')}</p>
          <h1>{t('Logs')}</h1>
          <p>{t(view.about)}</p>
        </div>
      </div>

      <div className="logs-switch" role="radiogroup" aria-label={t('Which log to show')}>
        {VIEWS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={view.key === key}
            className={view.key === key ? 'is-active' : ''}
            onClick={() => choose(key)}
          >
            <Icon size={17} aria-hidden="true" /> {t(label)}
          </button>
        ))}
      </div>

      {view.key === 'activity' ? <ActivityLogPage embedded /> : <WorkLogs />}
    </div>
  )
}
