import React from 'react'
import { Plus } from 'lucide-react'

// Phone list cards in the same format as the platform Businesses list (pages/platform/BusinessList.jsx):
// the name with contact lines and a status badge, a grey grid of facts, then rows of action buttons.
// Phone spacing comes from the .record-* rules in styles/mobile.css, shared with that page.

export function RecordCard({ title, lines = [], badge, facts = [], children }) {
  return (
    <article className="record-card rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-base font-bold text-slate-900">{title}</h2>
          {lines.filter(Boolean).map((line, index) => (
            <p key={index} className={`${index === 0 ? 'mt-1' : 'mt-0.5'} truncate text-xs text-slate-500`}>{line}</p>
          ))}
        </div>
        {badge}
      </div>

      {facts.length > 0 && (
        <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3 text-sm">
          {facts.map((fact) => (
            <div key={fact.label} className="min-w-0">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{fact.label}</p>
              <p className="mt-0.5 truncate font-semibold text-slate-800">{fact.value}</p>
            </div>
          ))}
        </div>
      )}

      {children}
    </article>
  )
}

/** A row of card buttons. The first row sits further from the facts above it. */
export function RecordActions({ first = false, children }) {
  return <div className={`${first ? 'mt-4' : 'mt-2'} flex flex-wrap items-center gap-2`}>{children}</div>
}

const BUTTON_TONES = {
  indigo: 'flex-1 bg-indigo-600 text-white shadow-sm hover:bg-indigo-700',
  blue: 'flex-1 bg-blue-600 text-white shadow-sm hover:bg-blue-700',
  outline: 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50',
  amber: 'flex-1 border border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100',
  emerald: 'flex-1 border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100',
  red: 'flex-1 border border-red-200 bg-red-50 text-red-700 hover:bg-red-100',
}

export function RecordButton({ tone = 'outline', className = '', ...props }) {
  return (
    <button
      type="button"
      className={`min-h-11 rounded-xl px-3 py-2 text-sm font-semibold disabled:opacity-50 ${BUTTON_TONES[tone] || BUTTON_TONES.outline} ${className}`}
      {...props}
    />
  )
}

const BADGE_TONES = {
  blue: 'bg-blue-100 text-blue-700',
  emerald: 'bg-emerald-100 text-emerald-700',
  red: 'bg-red-100 text-red-700',
  amber: 'bg-amber-100 text-amber-700',
  slate: 'bg-slate-100 text-slate-600',
}

export function RecordBadge({ tone = 'slate', children }) {
  return <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${BADGE_TONES[tone] || BADGE_TONES.slate}`}>{children}</span>
}

/**
 * Phones: the add button floats above the tab bar, so it stays in reach while scrolling the cards.
 * Hidden on computers, where the page header has the add button (give that one .record-list-add).
 */
export function RecordFab({ label, onClick, tone = 'indigo' }) {
  const colour = tone === 'blue' ? 'bg-blue-600 hover:bg-blue-700' : 'bg-indigo-600 hover:bg-indigo-700'
  return (
    <button type="button" onClick={onClick} className={`record-fab ${colour}`}>
      <Plus aria-hidden="true" />
      <span>{label}</span>
    </button>
  )
}

/** Shown in place of the cards when nothing matches. */
export function RecordEmpty({ children }) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-10 text-center text-sm text-slate-500">
      {children}
    </div>
  )
}
