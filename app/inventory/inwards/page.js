import { db, requireRole } from '@/lib/server'
import { invMasters, storeLabel } from '@/lib/inventory'
import { day, qty, today } from '@/lib/tas'
import { DateRange, FilterSelect, IntentLink, LinkBusy } from '../../ui'
import InvTabs from '../InvTabs'

export const metadata = { title: 'RM Inwards' }

const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '')
const LIMIT = 500

const TYPE_META = {
  GRN: ['GRN QC', 'b-ok'],
  ISSUE: ['Line issue', 'b-info'],
  OPENING: ['Opening stock', 'b-none'],
  REGRIND: ['Regrind', 'b-teal'],
  STRIP: ['Stripped', 'b-teal'],
  ADJUST: ['Adjustment', 'b-warn'],
}

// Item-wise raw material inward records (stock_moves where qty > 0): GRN QC, opening stock, line issues, regrind, adjustments.
export default async function RmInwards({ searchParams }) {
  const sp = await searchParams
  const to = isDay(sp.to) ? sp.to : today()
  const from = isDay(sp.from) && sp.from <= to ? sp.from : `${to.slice(0, 8)}01`
  const store = /^\d+$/.test(sp.store || '') ? sp.store : ''
  const term = String(sp.q || '').trim()

  let q = db().from('stock_moves')
    .select('id, move_date, store_id, material_id, qty, ref_type, ref_no, batch_no, note, by_name, s:stores(name, plant_code, type), m:materials(code, name, uom)')
    .gt('qty', 0)
    .gte('move_date', from)
    .lte('move_date', to)
    .order('move_date', { ascending: false })
    .order('id', { ascending: false })
    .limit(LIMIT)
  if (store) q = q.eq('store_id', Number(store))

  const [, { missing, stores }, { data: rawRows, error }] = await Promise.all([
    requireRole('manager'),
    invMasters(),
    q,
  ])

  const rmStores = stores.filter((s) => s.type !== 'FG')
  const t = term.toLowerCase()
  const rows = (rawRows || []).filter((r) =>
    !t || `${r.ref_no || ''} ${r.batch_no || ''} ${r.m?.code || ''} ${r.m?.name || ''} ${r.note || ''} ${r.by_name || ''} ${r.s?.name || ''}`.toLowerCase().includes(t)
  )

  const href = (over = {}) => {
    const p = { from, to, store, q: term, ...over }
    const qs = new URLSearchParams(Object.entries(p).filter(([, v]) => v != null && v !== '')).toString()
    return `/inventory/inwards${qs ? `?${qs}` : ''}`
  }

  return (
    <>
      <InvTabs tab="" missing={missing} />

      {error && !missing && (
        <div className="banner error">
          <i className="ph ph-warning-circle" />Couldn&apos;t load RM inwards. Press Refresh to try again.
        </div>
      )}

      <div className="card">
        <div className="tbl-top f-wrap gap-12">
          <div className="d-flex ai-c gap-8 f-wrap">
            <IntentLink href="/inventory" className="btn btn-ghost btn-sm" title="Back to Raw material">
              <LinkBusy /><i className="ph ph-arrow-left" />Back
            </IntentLink>
            <h2 className="tbl-ttl m-0">
              <i className="ph ph-sign-in" />RM Inwards
              <span className="badge b-none">{rows.length}</span>
            </h2>
          </div>

          <form action="/inventory/inwards" method="GET" className="tbl-filters">
            <FilterSelect key={store} name="store" defaultValue={store} aria-label="Filter by store" className="flt-sel">
              <option value="">All RM &amp; line stores</option>
              {rmStores.map((s) => <option key={s.id} value={s.id}>{storeLabel(s)}</option>)}
            </FilterSelect>

            <div className="sw">
              <i className="ph ph-magnifying-glass" />
              <input
                key={term}
                className="tsearch"
                name="q"
                defaultValue={term}
                placeholder="Ref no, batch, material or note…"
                aria-label="Search RM inwards"
              />
            </div>

            <DateRange from={from} to={to} />

            {(store || term) && (
              <IntentLink href={href({ store: '', q: '' })} className="btn-link text-xs danger ml-4">
                <i className="ph ph-x" />Reset
              </IntentLink>
            )}
          </form>
        </div>

        <div className="tbl-wrap">
          {rows.length > 0 ? (
            <table className="tbl">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Reference</th>
                  <th>Type</th>
                  <th>Store</th>
                  <th>Material</th>
                  <th>Batch</th>
                  <th className="r">Qty</th>
                  <th>Note</th>
                  <th>By</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const [typeLbl, typeCls] = TYPE_META[r.ref_type] || ['Inward', 'b-teal']
                  return (
                    <tr key={r.id}>
                      <td className="nowrap" data-label="Date">{day(r.move_date)}</td>
                      <td className="nowrap fw6" data-label="Reference">{r.ref_no || <span className="muted">—</span>}</td>
                      <td data-label="Type"><span className={`badge ${typeCls}`}>{typeLbl}</span></td>
                      <td className="nowrap" data-label="Store">{r.s ? storeLabel(r.s) : '—'}</td>
                      <td data-label="Material">
                        <span className="mat-name">{r.m?.name || '—'}</span>
                        {r.m?.code && <span className="mat-sub">{r.m.code}</span>}
                      </td>
                      <td className="nowrap" data-label="Batch">{r.batch_no || <span className="muted">—</span>}</td>
                      <td className="num fw6" style={{ color: 'var(--ok-fg)' }} data-label="Qty">
                        +{qty(r.qty)} {r.m?.uom || ''}
                      </td>
                      <td data-label="Note">{r.note || <span className="muted">—</span>}</td>
                      <td data-label="By">{r.by_name || <span className="muted">—</span>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          ) : (
            <div className="empty">
              <i className="ph ph-sign-in" />
              <h3>No RM inwards in this period</h3>
              <p>Try widening the date range or clearing filters.</p>
            </div>
          )}
        </div>
      </div>
    </>
  )
}
