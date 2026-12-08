import React from 'react'
import { usePreferences } from '../context/PreferencesContext'

/**
 * The business's receipt, drawn from a receipt document (backend services/receiptDocument.js):
 * the business's own details, its receipt layout settings (lines shown / custom texts), the
 * order, the payment and who confirmed it. Staff (operator receipt page) and customers (after
 * the waiter's table scan) see this same receipt.
 */

const money = (value) => Number(value || 0).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })

const when = (iso) => {
  const date = iso ? new Date(iso) : null
  if (!date || !Number.isFinite(date.getTime())) return { date: '-', time: '-' }
  return {
    date: date.toLocaleDateString('en-GB'),
    time: date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
  }
}

export default function BusinessReceipt({ doc }) {
  const { t } = usePreferences()
  if (!doc) return null
  const s = doc.settings || {}
  const show = (key) => s[key] !== false
  const text = (custom, own) => (String(custom || '').trim() ? custom : own)
  const business = doc.business || {}
  const issued = when(doc.issuedAt)
  const paid = doc.payment?.status === 'PAID'
  const confirmed = doc.confirmation ? when(doc.confirmation.at) : null
  const served = doc.servedBy ? when(doc.servedBy.at) : null

  const meta = [
    show('showReceiptNo') && [t('Receipt No:'), doc.receiptNo],
    show('showDate') && [t('Date:'), issued.date],
    show('showTime') && [t('Time:'), issued.time],
    show('showWaiter') && [t('Waiter:'), doc.waiterName || t('Operator')],
    show('showTable') && [t('Table:'), doc.table ? `${t('Table')} ${doc.table}` : doc.tableName || '-'],
    show('showOrderType') && [t('Order Type:'), t(doc.orderType || '')],
    show('showClientName') && [t('Client Name:'), doc.customerName || t('Walk-in')],
    show('showClientPhone') && [t('Phone:'), doc.customerPhone || '-'],
  ].filter(Boolean)

  return (
    <div className="operator-receipt-paper business-receipt relative w-full max-w-[380px] bg-white shadow-2xl drop-shadow-xl my-4 print:shadow-none">
      <div className="absolute top-0 left-0 right-0 h-1 bg-[radial-gradient(circle,_transparent_70%,_#e5e7eb_70%)] bg-[length:10px_10px]" />

      <div className="operator-receipt-content px-6 py-8 space-y-4">
        <div className="operator-receipt-business text-center">
          {show('showBusinessName') && (
            <h1 className="text-xl font-extrabold tracking-wide text-black uppercase">{text(s.businessNameText, business.name)}</h1>
          )}
          {show('showDescription') && text(s.descriptionText, business.description) && (
            <p className="text-xs font-medium text-gray-700 mt-1">{text(s.descriptionText, business.description)}</p>
          )}
          {show('showAddress') && text(s.addressText, business.address) && (
            <p className="text-xs text-gray-700 mt-1">{text(s.addressText, business.address)}</p>
          )}
          {show('showPhone') && text(s.phoneText, business.phone) && (
            <p className="text-xs text-gray-700 font-medium">{t('Tel:')} {text(s.phoneText, business.phone)}</p>
          )}
          {show('showEmail') && text(s.emailText, business.email) && (
            <p className="text-xs text-gray-700">{t('Email:')} {text(s.emailText, business.email)}</p>
          )}
          {show('showTin') && text(s.tinText, business.tin) && (
            <p className="text-xs text-gray-700">{t('TIN:')} {text(s.tinText, business.tin)}</p>
          )}
        </div>

        <div className="border-b-2 border-dashed border-gray-400 my-2" />

        <h2 className="text-center font-bold text-base text-black uppercase tracking-wider mb-2">{t('Receipt')}</h2>

        {meta.length > 0 && (
          <div className="operator-receipt-meta receipt-meta-grid text-xs text-gray-800">
            {meta.map(([label, value]) => (
              <span key={label}><strong>{label}</strong> {value}</span>
            ))}
          </div>
        )}

        {show('showItems') && (
          <>
            <div className="border-b-2 border-dashed border-gray-400 my-2" />
            <div className="receipt-item-row text-xs font-bold text-black border-b border-gray-300 pb-1 mb-2">
              <span>{t('Item')}</span>
              <span className="text-center">{t('Qty')}</span>
              <span className="text-right">{t('Price')}</span>
              <span className="text-right">{t('Total')}</span>
            </div>
            <div className="operator-receipt-items space-y-2 text-xs text-gray-800">
              {(doc.items || []).map((item, index) => (
                <div key={index} className="receipt-item-row">
                  <span className="font-medium" style={{ overflowWrap: 'anywhere' }}>{item.name}</span>
                  <span className="text-center">{item.quantity}</span>
                  <span className="text-right">{money(item.unitPrice)}</span>
                  <span className="text-right font-medium">{money(item.lineTotal)}</span>
                </div>
              ))}
            </div>
          </>
        )}

        <div className="border-b-2 border-dashed border-gray-400 my-2" />

        {(show('showSubtotal') || show('showDiscount')) && (
          <div className="text-xs space-y-1">
            {show('showSubtotal') && (
              <div className="flex justify-between font-medium"><span>{t('Subtotal')}</span><span>{money(doc.subtotal)}</span></div>
            )}
            {show('showDiscount') && (
              <div className="flex justify-between text-gray-600"><span>{t('Discount')}</span><span>{money(doc.discount)}</span></div>
            )}
          </div>
        )}

        {show('showTotal') && (
          <>
            <div className="border-b-2 border-black my-1" />
            <div className="flex justify-between items-center text-base font-extrabold text-black">
              <span>{t('TOTAL')}</span>
              <span>{money(doc.total)} {doc.currency || t('RWF')}</span>
            </div>
            <div className="border-b-2 border-black my-1" />
          </>
        )}

        <div className="text-xs space-y-1 mt-2">
          {show('showPaymentMethod') && (
            <div className="flex justify-between"><span className="font-semibold">{t('Payment Method:')}</span><span>{doc.payment?.methodLabel ? t(doc.payment.methodLabel) : '-'}</span></div>
          )}
          {show('showAmountPaid') && (
            <div className="flex justify-between"><span className="font-semibold">{t('Amount Paid:')}</span><span>{money(doc.payment?.amountPaid)}</span></div>
          )}
          {show('showPaymentRef') && (
            <div className="flex justify-between gap-3"><span className="font-semibold">{t('Payment Ref:')}</span><span className="break-all text-right">{doc.payment?.reference || '-'}</span></div>
          )}
          {show('showPaymentStatus') && (
            <div className="flex justify-between">
              <span className="font-semibold">{t('Status:')}</span>
              <span className={`font-bold ${paid ? 'text-green-600' : 'text-amber-600'}`}>{paid ? t('PAID') : t('PENDING')}</span>
            </div>
          )}
          {doc.servedBy?.by && (
            <div className="flex justify-between gap-3">
              <span className="font-semibold">{t('Served by:')}</span>
              <span className="text-right">{doc.servedBy.by} · {served.date} {served.time}</span>
            </div>
          )}
          {doc.payment?.receivedBy && (
            <div className="flex justify-between"><span className="font-semibold">{t('Received by:')}</span><span>{doc.payment.receivedBy}</span></div>
          )}
          {doc.confirmation && (
            <div className="flex justify-between gap-3">
              <span className="font-semibold">{t('Confirmed by:')}</span>
              <span className="text-right">{doc.confirmation.by || t('Waiter')} · {confirmed.date} {confirmed.time}</span>
            </div>
          )}
        </div>

        {show('showCustomerNumber') && (
          <>
            <div className="border-b-2 border-dashed border-gray-400 my-2" />
            <p className="text-xs text-gray-800"><strong>{t('Customer Number:')}</strong> {doc.customerPhone || '-'}</p>
          </>
        )}

        {show('showFooterNote') && (
          <div className="text-center mt-4 space-y-1">
            <p className="text-xs italic text-gray-700">{text(s.footerNoteText, t('Thank you for dining with us!'))}</p>
          </div>
        )}
      </div>

      <div className="absolute -bottom-2 left-0 right-0 h-1 bg-[radial-gradient(circle,_transparent_70%,_#e5e7eb_70%)] bg-[length:10px_10px]" />
    </div>
  )
}
