import Link from 'next/link'
import { CustName } from '../../ui'
import { requireRole } from '@/lib/server'
import { period, sales } from '@/lib/reports'
import { STATUS, day, money } from '@/lib/tas'
import ReportsHead from './ReportsHead'

export const metadata = { title: { absolute: 'Reports · TAS OS' } }

// Orders register: every quote dated in the period, newest first, with the totals a register ends on.
export default async function Reports({ searchParams }) {
  await requireRole('manager') // admin + manager
  const p = period(await searchParams)
  const s = await sales(p)
  const rows = [...s.orders].sort((a, b) => (a.quote_date < b.quote_date ? 1 : a.quote_date > b.quote_date ? -1 : b.id - a.id))
  const quoted = rows.reduce((t, o) => t + s.totalOf(o), 0)

  return (
    <>
      <ReportsHead tab="" p={p} exports={[['orders', 'Orders'], ['lines', 'Order lines'], ['dispatches', 'Dispatches'], ['invoices', 'Invoices']]} />
      <div className="card">
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>
                <th>Quote no</th>
                <th>Date</th>
                <th>Customer</th>
                <th>Salesperson</th>
                <th>Status</th>
                <th className="r">Total (SAR)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((o) => (
                <tr key={o.id}>
                  <td className="nowrap"><Link prefetch={false} href={`/orders?view=${o.id}`} className="qno">{o.quote_no}</Link></td>
                  <td className="nowrap" data-label="Date">{day(o.quote_date)}</td>
                  <td className="fw6 c-cust" data-label="Customer"><CustName name={o.customer_name} /></td>
                  <td data-label="Salesperson">{o.salesperson_name || '—'}</td>
                  <td className="nowrap" data-label="Status"><span className={`badge b-${o.status}`}>{STATUS[o.status] || o.status}</span></td>
                  <td className="num nowrap r" data-label="Total (SAR)">{money(s.totalOf(o))}</td>
                </tr>
              ))}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr>
                  <td colSpan={2} className="fw7">Total</td>
                  <td colSpan={3} className="sub">{rows.length} {rows.length === 1 ? 'quote' : 'quotes'} · {s.approved} approved (SAR {money(s.value)})</td>
                  <td className="num fw7 r">{money(quoted)}</td>
                </tr>
              </tfoot>
            )}
          </table>
          {!rows.length && (
            <div className="empty">
              <i className="ph ph-file-text" />
              <h3>No quotes in this period</h3>
              <p>Pick a longer period from the date menu above.</p>
            </div>
          )}
        </div>
      </div>
    </>
  )
}
