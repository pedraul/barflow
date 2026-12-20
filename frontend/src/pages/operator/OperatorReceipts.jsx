import { usePreferences } from '../../context/PreferencesContext'
import OrderStatusBadge from '../../components/OrderStatusBadge'
import OrderTableHeading from '../../components/OrderTableHeading'
import { orderCardStyle } from '../../utils/orderStatus'
import BackButton from '../../components/BackButton'
import OperatorMobileNav from '../../components/OperatorMobileNav'
import AppPreferences from '../../components/AppPreferences'
import React, { useEffect, useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { fetchOperatorOrders } from '../../api/endpoints'
import api from '../../api/axios'
import { useLiveTick } from '../../live/liveUpdates'
import { ChefHat, CheckCircle2, FileText, Printer, GlassWater, FileSpreadsheet, User, LogOut } from 'lucide-react'
import OrderSearchBar from '../../components/OrderSearchBar'
import { filterOrdersBySearch } from '../../utils/orderSearch'
const MONEY = (v) => `${Number(v || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`

function SidebarLink({ icon, label, badge, badgeColor, status, active, onClick }) {
  return (
    <a href="#" onClick={(e) => { e.preventDefault(); onClick?.() }} className={`flex items-center justify-between px-3 py-2 rounded-lg hover:bg-slate-800/60 hover:text-white transition group ${active ? 'font-medium' : ''} text-slate-400`}>
      <div className="flex items-center gap-3">
        <span className={active ? 'text-slate-400' : 'text-slate-500 group-hover:text-slate-300'}>{icon}</span>
        <span className="font-medium">{label}</span>
      </div>
      {badge !== undefined && (
        <span className={`text-[11px] font-bold px-1.5 py-0.5 rounded-full ${badgeColor}`}>
          {badge}
        </span>
      )}
      {status && <span className={`w-2 h-2 rounded-full ${status}`}></span>}
    </a>
  )
}

export default function OperatorReceipts() {
  const { t } = usePreferences()
  const navigate = useNavigate()
  const { token } = useAuth()
  // Goes up when someone else in the business changes data, so the list reloads.
  const liveTick = useLiveTick()
  const [tab, setTab] = useState('printed')
  const [receipts, setReceipts] = useState([])
  const [loading, setLoading] = useState(true)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [search, setSearch] = useState('')
  const location = useLocation()

  // Following any link or tab collapses the menu so only the chosen page is shown.
  useEffect(() => {
    setMobileMenuOpen(false)
  }, [location.key])

  useEffect(() => {
    const load = async () => {
      try {
        const res = await api.get('/operator/orders')
        setReceipts(res.data || [])
      } catch (e) {
        console.error(e)
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [token, liveTick])

  const printedReceipts = receipts.filter((r) => r.status === 'Served' || r.status === 'Paid')
  const shownReceipts = filterOrdersBySearch(receipts, search)

  return (
    <div className="operator-shell flex flex-col md:flex-row min-h-screen bg-slate-50 text-slate-800 font-sans antialiased">
      {/* Mobile overlay */}
      {mobileMenuOpen && (
        <div className="sidebar-overlay" onClick={() => setMobileMenuOpen(false)} />
      )}

      {/* Mobile topbar */}
      <header className="mobile-topbar app-topbar">
        <button
          type="button"
          className="mobile-menu-button"
          onClick={() => setMobileMenuOpen((prev) => !prev)}
          aria-label={t("Toggle navigation")}
        >
          {mobileMenuOpen ? '✕' : '☰'}
        </button>
        <BackButton fallback="/operator/orders" />
        <div className="mobile-brand">BarFlow</div>
        <div className="mobile-page-title">{t("Printed Receipts")}</div>
      </header>

      {/* Phone bottom tabs (the Menu tab opens the drawer below) */}
      <OperatorMobileNav menuOpen={mobileMenuOpen} onMenu={() => setMobileMenuOpen((open) => !open)} />

      {/* Desktop sidebar */}
      <aside className="operator-desktop-sidebar hidden md:flex w-64 bg-[#0B132B] text-slate-400 flex flex-col justify-between shrink-0">
        <div>
          <div className="h-16 flex items-center gap-2 px-6 border-b border-slate-800 text-white font-bold text-xl">
            <div className="p-1.5 bg-blue-600 rounded-lg text-white">
              <GlassWater size={20} className="transform rotate-180" />
            </div>
            <span>BarFlow</span>
          </div>

          <nav className="p-4 space-y-6 text-sm">
            <div>
              <p className="px-3 text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">{t("Order Management")}</p>
              <div className="space-y-1">
                <SidebarLink icon={<FileText size={18} />} label={t("New Orders")} onClick={() => navigate('/operator/orders')} />
                <SidebarLink icon={<ChefHat size={18} />} label={t("Preparing")} onClick={() => navigate('/operator/orders')} />
                <SidebarLink icon={<CheckCircle2 size={18} />} label={t("Ready")} onClick={() => navigate('/operator/orders')} />
                <SidebarLink icon={<FileText size={18} />} label={t("All Orders")} onClick={() => navigate('/operator/orders')} />
              </div>
            </div>

            <div>
              <p className="px-3 text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">{t("Receipts")}</p>
              <div className="space-y-1">
                <SidebarLink icon={<Printer size={18} />} label={t("Printed Receipts")} active={tab === 'printed'} onClick={() => setTab('printed')} />
              </div>
            </div>

            <div>
              <p className="px-3 text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">{t("Other")}</p>
              <div className="space-y-1">
                <SidebarLink icon={<FileSpreadsheet size={18} />} label={t("Reports")} onClick={() => navigate('/operator/reports')} />
                <SidebarLink icon={<User size={18} />} label={t("My Account")} onClick={() => navigate('/account')} />
              </div>
            </div>
          </nav>
        </div>

        <div className="p-4 border-t border-slate-800">
          <button onClick={() => { navigate('/login') }} className="flex items-center gap-3 px-3 py-2.5 text-red-400 hover:bg-red-950/30 rounded-lg font-medium transition w-full">
            <LogOut size={18} />{t("Logout")}</button>
        </div>
      </aside>

      {/* Mobile sidebar drawer */}
      <aside
        className={`operator-sidebar-mobile ${mobileMenuOpen ? 'operator-sidebar-open' : ''}`}
        onClick={() => setMobileMenuOpen(false)}
      >
        <div>
          <div className="h-16 flex items-center gap-2 px-6 border-b border-slate-800 text-white font-bold text-xl">
            <div className="p-1.5 bg-blue-600 rounded-lg text-white">
              <GlassWater size={20} className="transform rotate-180" />
            </div>
            <span>BarFlow</span>
          </div>

          <nav className="p-4 space-y-6 text-sm">
            <div>
              <p className="px-3 text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">{t("Order Management")}</p>
              <div className="space-y-1">
                <SidebarLink icon={<FileText size={18} />} label={t("New Orders")} onClick={() => navigate('/operator/orders')} />
                <SidebarLink icon={<ChefHat size={18} />} label={t("Preparing")} onClick={() => navigate('/operator/orders')} />
                <SidebarLink icon={<CheckCircle2 size={18} />} label={t("Ready")} onClick={() => navigate('/operator/orders')} />
                <SidebarLink icon={<FileText size={18} />} label={t("All Orders")} onClick={() => navigate('/operator/orders')} />
              </div>
            </div>

            <div>
              <p className="px-3 text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">{t("Receipts")}</p>
              <div className="space-y-1">
                <SidebarLink icon={<Printer size={18} />} label={t("Printed Receipts")} active={tab === 'printed'} onClick={() => setTab('printed')} />
              </div>
            </div>

            <div>
              <p className="px-3 text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">{t("Other")}</p>
              <div className="space-y-1">
                <SidebarLink icon={<FileSpreadsheet size={18} />} label={t("Reports")} onClick={() => navigate('/operator/reports')} />
                <SidebarLink icon={<User size={18} />} label={t("My Account")} onClick={() => navigate('/account')} />
              </div>
            </div>
          </nav>
        </div>

        <div className="drawer-preferences" onClick={(event) => event.stopPropagation()}><AppPreferences inline /></div>
        <div className="p-4 border-t border-slate-800">
          <button onClick={() => { navigate('/login') }} className="flex items-center gap-3 px-3 py-2.5 text-red-400 hover:bg-red-950/30 rounded-lg font-medium transition w-full">
            <LogOut size={18} />{t("Logout")}</button>
        </div>
      </aside>

      {/* MAIN CONTENT */}
      <div className="flex-1 flex flex-col h-screen overflow-hidden">
        <header className="h-16 bg-white border-b border-slate-200 flex items-center justify-between px-6 shrink-0">
          <div className="flex items-center gap-4">
            <h1 className="text-lg font-semibold text-slate-900">{t("Receipts")}</h1>
          </div>
          <div className="flex items-center gap-6">
            <button className="flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 border border-slate-200 px-3 py-1.5 rounded-lg shadow-sm">
              {t("Print")}</button>
            <div className="flex items-center gap-3 border-l pl-6 border-slate-200">
              <div className="w-9 h-9 rounded-full bg-slate-200 flex items-center justify-center text-slate-600 font-bold text-sm">{t("OP")}</div>
              <div className="text-left">
                <p className="text-sm font-semibold text-slate-900 leading-tight">{t("Operator")}</p>
                <p className="text-xs text-emerald-600 flex items-center gap-1"><span className="w-1.5 h-1.5 bg-emerald-500 rounded-full inline-block"></span>{' '}{t("Online")}</p>
              </div>
            </div>
          </div>
        </header>

        <main className="operator-main flex-1 overflow-y-auto p-6">
          <div className="bg-white border border-slate-200 rounded-xl shadow-sm">
            <div className="flex border-b border-slate-200">
              <button onClick={() => setTab('printed')} className={`px-6 py-3 text-sm font-semibold transition ${tab === 'printed' ? 'border-b-2 border-blue-600 text-blue-600' : 'text-slate-600 hover:text-slate-900'}`}>{t("Printed Receipts")}</button>
            </div>

            <div className="p-4 space-y-4">
              {receipts.length > 0 && (
                <OrderSearchBar value={search} onChange={setSearch} shown={shownReceipts.length} total={receipts.length} />
              )}
              {loading ? (
                <div className="text-center text-slate-400 py-8">{t("Loading receipts...")}</div>
              ) : receipts.length === 0 ? (
                <div className="text-center text-slate-400 py-8">{t("No receipts")}</div>
              ) : shownReceipts.length === 0 ? (
                <div className="text-center text-slate-400 py-8">{t("No orders match your search.")}</div>
              ) : shownReceipts.map((receipt) => (
                <div key={receipt.id} className="border border-slate-100 rounded-xl p-4 transition space-y-3" style={orderCardStyle(receipt.status)}>
                  <OrderTableHeading order={receipt} />
                  <div className="flex justify-between items-center">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900 text-sm">{t("Order")} {receipt.orderNumber}</span>
                      <OrderStatusBadge status={receipt.status} />
                    </div>
                    <span className="text-[11px] text-slate-500 font-medium">{receipt.createdAt}</span>
                  </div>
                  <div className="space-y-1">
                    {(receipt.items || []).map((item, idx) => (
                      <div key={idx} className="flex justify-between text-xs text-slate-600">
                        <span>{item.name}</span>
                        <span className="text-slate-500">{t("x")}{item.quantity}</span>
                        <span className="font-medium text-slate-700">{MONEY(item.price)}</span>
                      </div>
                    ))}
                  </div>
                  <div className="border-t border-dashed border-slate-200 pt-2 flex justify-between items-center">
                    <span className="text-xs text-slate-500 font-bold">{t("Total")}</span>
                    <span className="text-sm font-black text-slate-900">{MONEY(receipt.total)}</span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    <button onClick={() => navigate(`/operator/receipt/${receipt.id}`)} className="text-xs font-semibold border border-slate-200 text-slate-600 py-1.5 rounded-md hover:bg-white transition bg-white shadow-xs">{t("View")}</button>
                    <button onClick={() => { navigate(`/operator/receipt/${receipt.id}`); }} className="text-xs font-semibold border border-slate-200 text-slate-600 py-1.5 rounded-md hover:bg-white transition flex items-center justify-center gap-1 bg-white shadow-xs">{' '}{t("Print")}</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </main>
      </div>
    </div>
  )
}
