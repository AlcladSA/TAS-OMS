import Link from 'next/link'
import { requireRole } from '@/lib/server'
import { dispatch, period } from '@/lib/reports'
import { day, int, money } from '@/lib/tas'
import ReportsHead from '../ReportsHead'
import { CustName } from '@/app/ui'

export const metadata = { title: 'Dispatch · Reports' }

const daysCell = (v) => (v == null ? <span className="muted">—</span> : v)

// Delivery Orders dated in the period, with how long each step took.
export default async function Dispatch({ searchParams }) {
  await requireRole('manager') // admin + manager
  const p = period(await searchParams)
  const d = await dispatch(p)
  return (
    <>
      <ReportsHead tab="dispatch" p={p} exports={[['dispatches', 'Dispatches'], ['invoices', 'Invoices']]} />

      <div className="stats">
        {[
          ['', d.rows.length, 'Delivery orders'],
          ['', int(d.pcs), 'Pieces on DOs'],
          ['', money(d.m2), 'M² on DOs'],
          ['', d.toDo ?? '—', 'Days, approval to first DO'],
          ['', d.toPi ?? '—', 'Days, DO to PI'],
          [d.noPi ? 'cr' : '', d.noPi, 'DOs without a PI'],
        ].map(([cls, n, l]) => (
          <div key={l} className="stat"><div className={`stat-n ${cls}`}>{n}</div><div className="stat-l">{l}</div></div>
        ))}
      </div>

      <div className="card">
        <div className="tbl-wrap">
          <table className="tbl dispatch-tbl">
            <thead>
              <tr>
                <th>DO No</th><th>DO Date</th><th>Quote No</th><th>Customer</th><th className="c-veh">Vehicle</th>
                <th className="r">PCS</th><th className="r c-m2">M2</th><th className="r" title="First DO of an order only">Days approval → DO</th>
                <th>PI No</th><th className="r c-dopi">Days DO → PI</th>
              </tr>
            </thead>
            <tbody>
              {d.rows.map((r) => (
                <tr key={r.id}>
                  <td className="nowrap fw6">{r.do_no}</td>
                  <td className="nowrap muted">{day(r.do_date)}</td>
                  <td className="nowrap"><Link prefetch={false} className="qno" href={`/orders?view=${r.order?.id}`}>{r.order?.quote_no}</Link></td>
                  <td className="fw6"><CustName name={r.order?.customer_name} /></td>
                  <td className="nowrap c-veh">{r.vehicle_no || <span className="muted">—</span>}</td>
                  <td className="num">{int(r.pcs)}</td>
                  <td className="num c-m2">{money(r.m2)}</td>
                  <td className="num">{daysCell(r.toDo)}</td>
                  <td className="nowrap">{r.pi_no || <span className="badge b-warn">Pending PI</span>}</td>
                  <td className="num c-dopi">{daysCell(r.toPi)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!d.rows.length && <div className="empty"><i className="ph ph-truck" /><h3>No delivery orders in this period</h3><p>Pick a wider date range.</p></div>}
        </div>
      </div>
    </>
  )
}
