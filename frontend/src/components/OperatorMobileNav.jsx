import React from 'react'
import { ClipboardList, Printer, FileSpreadsheet } from 'lucide-react'
import MobileTabBar from './MobileTabBar'

// Phone bottom tabs for the operator pages (they draw their own shell instead of the
// shared Layout). The Menu tab opens the page's existing navigation drawer.
// Orders is the operator's home: /operator and /operator/orders show the same page.
const OPERATOR_TABS = [
  { path: '/operator', label: 'Orders', icon: <ClipboardList aria-hidden="true" /> },
  { path: '/operator/receipts/printed', label: 'Receipts', icon: <Printer aria-hidden="true" /> },
  { path: '/operator/reports', label: 'Reports', icon: <FileSpreadsheet aria-hidden="true" /> },
]

export default function OperatorMobileNav({ menuOpen, onMenu }) {
  return <MobileTabBar tabs={OPERATOR_TABS} onMenu={onMenu} menuOpen={menuOpen} />
}
