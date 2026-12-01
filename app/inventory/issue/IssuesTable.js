import Link from 'next/link'
import { day, qty, storeLabel } from '@/lib/tas'

// Item-wise raw material outward records (one row per transfer_item, with its issue slip link).
export default function IssuesTable({ rows = [], q = '' }) {
  const viewHref = (id) => `/inventory/issue?${new URLSearchParams({ ...(q && { q }), view: id })}`

  if (!rows.length) {
    return (
      <div className="empty">
        <i className="ph ph-arrows-left-right" />
        <h3>No outwards yet</h3>
        <p>{q ? `Nothing matches "${q}".` : 'Outwards appear here when raw material is issued to a production line.'}</p>
      </div>
    )
  }

  return (
    <div className="tbl-wrap">
      <table className="tbl">
        <thead>
          <tr>
            <th>Date</th>
            <th>Issue No</th>
            <th>Material</th>
            <th className="r">Qty</th>
            <th>From</th>
            <th>To</th>
            <th>Requested by</th>
            <th>By</th>
            <th style={{ width: 48, textAlign: 'center' }}>Slip</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const t = r.transfer
            return (
              <tr key={r.id}>
                <td className="nowrap" data-label="Date">{day(t.doc_date)}</td>
                <td className="nowrap" data-label="Issue No">
                  <Link prefetch={false} href={viewHref(t.id)} className="qno">{t.doc_no}</Link>
                </td>
                <td data-label="Material">
                  <span className="mat-name">{r.m?.name || '—'}</span>
                  {r.m?.code && <span className="mat-sub">{r.m.code}</span>}
                </td>
                <td className="num fw6" data-label="Qty">
                  {qty(r.qty)} {r.m?.uom || ''}
                </td>
                <td data-label="From">{storeLabel(t.from)}</td>
                <td className="fw6" data-label="To">{storeLabel(t.to)}</td>
                <td data-label="Requested by">{t.requested_by || <span className="muted">—</span>}</td>
                <td data-label="By">{t.by_name || <span className="muted">—</span>}</td>
                <td style={{ textAlign: 'center' }} data-label="Slip">
                  <Link
                    prefetch={false}
                    href={viewHref(t.id)}
                    className="btn btn-ghost btn-xs btn-icon"
                    title="View / Print Slip"
                    aria-label={`View ${t.doc_no} slip`}
                  >
                    <i className="ph ph-printer" />
                  </Link>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
