import React from 'react'
import { useNavigate } from 'react-router-dom'
import Layout from '../components/Layout'
import {
  LayoutDashboard, ShoppingBag, CheckCircle2, BarChart3,
  FileText, User, ArrowLeftRight, TrendingUp,
  Scale, Receipt, RotateCcw, DollarSign, Settings, LogOut, MessageSquare, QrCode, Wallet, FolderOpen
} from 'lucide-react'
import { SidebarLink } from '../components/ui/SharedComponents'
import { useAuth } from '../context/AuthContext'
import { usePreferences } from '../context/PreferencesContext'
import GrantedStaffLinks from '../components/GrantedStaffLinks'
import { isAllBranchesView } from '../utils/accountantBranch'

const ACCOUNTANT_LINKS = [
  { section: 'Main', items: [
    { path: '/accountant/', label: 'Dashboard', icon: <LayoutDashboard size={18} /> },
    { path: '/accountant/reconciliations', label: 'Reconciliation', icon: <Scale size={18} /> },
    { path: '/accountant/qr', label: 'QR Orders', icon: <QrCode size={18} /> },
  ]},
  { section: 'Operations', items: [
    { path: '/accountant/orders', label: 'Orders', icon: <ShoppingBag size={18} /> },
    { path: '/accountant/sales-revenue', label: 'Sales & Revenue', icon: <TrendingUp size={18} /> },
    { path: '/accountant/payments', label: 'Payments', icon: <Receipt size={18} /> },
    { path: '/accountant/refunds', label: 'Refunds', icon: <RotateCcw size={18} /> },
  ]},
  { section: 'Finance', items: [
    { path: '/accountant/expenses', label: 'Expenses', icon: <Wallet size={18} /> },
    { path: '/accountant/documents', label: 'Documents', icon: <FolderOpen size={18} /> },
    { path: '/accountant/salary', label: 'Payroll', icon: <DollarSign size={18} /> },
    { path: '/accountant/transfers', label: 'Transfers', icon: <ArrowLeftRight size={18} /> },
    { path: '/accountant/profit', label: 'Profit & Revenue', icon: <TrendingUp size={18} /> },
    { path: '/accountant/taxes', label: 'Taxes', icon: <FileText size={18} /> },
    { path: '/accountant/reports', label: 'Reports', icon: <BarChart3 size={18} /> },
  ]},
  { section: 'Other', items: [
    { path: '/accountant/settings', label: 'System settings', icon: <Settings size={18} />, perm: 'canManageSettings' },
    { path: '/account', label: 'My account', icon: <User size={18} /> },
  ]},
]

// Phone bottom tabs: the most used pages (the rest are in the Menu tab).
const ACCOUNTANT_TABS = [
  { path: '/accountant/', label: 'Home', icon: <LayoutDashboard size={22} /> },
  { path: '/accountant/orders', label: 'Orders', icon: <ShoppingBag size={22} /> },
  { path: '/accountant/payments', label: 'Payments', icon: <Receipt size={22} /> },
  { path: '/accountant/reports', label: 'Reports', icon: <BarChart3 size={22} /> },
]
const ACCOUNTANT_ITEMS = ACCOUNTANT_LINKS.flatMap((section) => section.items)

export default function AccountantLayout({ children }) {
  const navigate = useNavigate()
  const { logout, permissions } = useAuth()
  const { t } = usePreferences()

  const handleLogout = async () => {
    await logout()
    navigate('/login')
  }

  const sidebar = (
    <div className="flex flex-col h-full accountant-sidebar">
      <nav className="p-4 space-y-6 text-sm flex-1">
        {ACCOUNTANT_LINKS.map((section) => (
          <div key={section.section}>
            <p className="px-3 text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">{t(section.section)}</p>
            <div className="space-y-1">
              {section.items.filter((item) => !item.perm || permissions[item.perm]).map((item) => (
                <SidebarLink key={item.path} icon={item.icon} label={t(item.label)} onClick={() => navigate(item.path)} />
              ))}
            </div>
          </div>
        ))}
        <GrantedStaffLinks />
      </nav>
      <div className="p-4">
        <button type="button" className="sidebar-link sidebar-logout" onClick={handleLogout}>
          <LogOut size={18} /> {t('Logout')}
        </button>
      </div>
    </div>
  )

  return <Layout sidebar={sidebar} links={ACCOUNTANT_ITEMS} tabs={ACCOUNTANT_TABS} logoutButton={
    <button type="button" className="mobile-logout-btn" onClick={handleLogout} title={t('Logout')}>{t('Logout')}</button>
  }>
    {isAllBranchesView() && (
      <div role="status" className="accountant-branch-notice">
        {t('You are viewing all branches. Choose one branch at the top of the page to record expenses, pay salaries, upload statements or send transfers.')}
      </div>
    )}
    {children}
  </Layout>
}
