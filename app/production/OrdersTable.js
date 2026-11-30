import Link from 'next/link'
import { storeLabel } from '@/lib/inventory'
import { SHIFTS, STEPS } from '@/lib/production'
import { day, qty } from '@/lib/tas'
import { ClickRow, DocView, LinkBusy } from '../ui'

// Production orders as one table, shared by the tabs that each show one step of them:
// act 'rm' = Issue RM (Production orders), 'output' = Enter output (Production entries), else the status (History).
// canAct: the user may do the action (Issue RM needs a manager). empty: what to say when there are none.
export default function OrdersTable({ rows, act, canAct = true, empty }) {
  if (!rows.length) return <div className="empty"><i className="ph ph-factory" /><h3>{empty[0]}</h3><p>{empty[1]}</p></div>
  return (
    <table className="tbl">
      <thead><tr><th>Production order</th><th>Product</th><th>Customer orders</th><th>Date · shift · line</th><th>Document</th><th className="r">Made / planned</th><th>{act ? 'Action' : 'Status'}</th></tr></thead>
      <tbody>
        {rows.map((p) => {
          const planned = p.items.reduce((n, i) => n + Number(i.qty), 0)
          const made = p.items.reduce((n, i) => n + Number(i.produced_qty), 0)
          return (
            <ClickRow key={p.id} href={`/production/order/${p.id}`}>
              <td className="nowrap"><Link prefetch={false} className="qno" href={`/production/order/${p.id}`}>{p.plan_no}</Link></td>
              <td data-label="Product"><span className="mat-name">{p.f?.code || '—'}</span>{p.f?.color_name && <span className="mat-sub">{p.f.color_name}</span>}</td>
              <td className="text-sm" data-label="Customer orders">{[...new Set(p.items.map((i) => i.o?.quote_no || 'Stock'))].join(', ')}</td>
              <td data-label="Date · shift · line">{day(p.plan_date)} · {SHIFTS[p.shift]}<span className="mat-sub">{storeLabel(p.line)}</span></td>
              <td data-label="Document" className="nowrap">
                {p.status !== 'CANCELLED' ? (
                  <DocView href={`/production/print?id=${p.id}`} icon="ph-file-text" label="Order doc" title={`${p.plan_no} · Production order`} />
                ) : (
                  <span className="muted">—</span>
                )}
              </td>
              <td className="num" data-label="Made / planned"><span className="fw6">{qty(made)}</span> / {qty(planned)}</td>
              <td data-label={act ? 'Action' : 'Status'}>
                {act === 'rm' && canAct ? (
                  <Link prefetch={false} href={`/production?issue=${p.id}`} scroll={false} className="btn btn-sm btn-warn"><LinkBusy /><i className="ph ph-arrows-left-right" />Issue RM</Link>
                ) : act === 'output' && canAct ? (
                  <Link prefetch={false} href={`/production/dpr?enter=${p.id}`} scroll={false} className="btn btn-sm btn-info"><LinkBusy /><i className="ph ph-factory" />Enter output</Link>
                ) : <span className={`badge ${STEPS[p.step]?.[1] || 'b-none'}`}>{STEPS[p.step]?.[0] || p.status}</span>}
                {p.close_reason && <span className="mat-sub" title={p.close_reason}>{p.close_reason.slice(0, 40)}</span>}
              </td>
            </ClickRow>
          )
        })}
      </tbody>
    </table>
  )
}
