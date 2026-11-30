import { db, requireRole } from '@/lib/server'
import { invMasters, storeLabel } from '@/lib/inventory'
import { fgAsMaterials, fgItems, prodMissing } from '@/lib/production'
import { day, money, qty, today } from '@/lib/tas'
import { DateRange, FilterSelect, IntentLink, LinkBusy } from '../../../ui'
import ProdTabs from '../../ProdTabs'
import FgMoveModal from '../FgMoveModal'

export const metadata = { title: 'FG Inwards & Outwards' }

const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '')
const LIMIT = 500

const TYPE_META = {
  QC: ['Production QC', 'b-ok'],
  DISPATCH: ['Dispatch DO', 'b-info'],
  CUT: ['Cut B-grade', 'b-warn'],
  OPENING: ['Opening stock', 'b-none'],
}

// Finished goods stock movements (fg_moves): QC pass, DO dispatches, B-grade cuts, opening stock, and manual
// inwards / outwards (?dir=in | ?dir=out).
export default async function FgMoves({ searchParams }) {
  const sp = await searchParams
  const to = isDay(sp.to) ? sp.to : today()
  const from = isDay(sp.from) && sp.from <= to ? sp.from : `${to.slice(0, 8)}01`
  const dir = sp.dir === 'in' ? 'in' : sp.dir === 'out' ? 'out' : ''
  const store = /^\d+$/.test(sp.store || '') ? sp.store : ''
  const term = String(sp.q || '').trim()

  let q = db().from('fg_moves')
    .select('id, move_date, store_id, fg_item_id, qty, ref_type, ref_no, dispatch_id, note, by_name, s:stores(name, plant_code), f:fg_items(code, color_name, b_grade, m2_per_pc)')
    .gte('move_date', from)
    .lte('move_date', to)
    .order('move_date', { ascending: false })
    .order('id', { ascending: false })
    .limit(LIMIT)
  if (store) q = q.eq('store_id', Number(store))
  if (dir === 'in') q = q.gt('qty', 0)
  if (dir === 'out') q = q.lt('qty', 0)

  const [, missing, { stores }, items, { data: rawRows, error }] = await Promise.all([
    requireRole('manager'),
    prodMissing(),
    invMasters(),
    fgItems(),
    q,
  ])

  const fgStores = stores.filter((s) => s.type === 'FG')
  const fgMaterials = fgAsMaterials(items)
  const t = term.toLowerCase()
  const rows = (rawRows || []).filter((r) =>
    !t || `${r.ref_no || ''} ${r.f?.code || ''} ${r.f?.color_name || ''} ${r.note || ''} ${r.by_name || ''} ${r.s?.name || ''}`.toLowerCase().includes(t)
  )

  const inPcs = rows.reduce((n, r) => n + (Number(r.qty) > 0 ? Number(r.qty) : 0), 0)
  const outPcs = rows.reduce((n, r) => n + (Number(r.qty) < 0 ? -Number(r.qty) : 0), 0)
  const inM2 = rows.reduce((n, r) => n + (Number(r.qty) > 0 ? Number(r.qty) * (Number(r.f?.m2_per_pc) || 0) : 0), 0)
  const outM2 = rows.reduce((n, r) => n + (Number(r.qty) < 0 ? -Number(r.qty) * (Number(r.f?.m2_per_pc) || 0) : 0), 0)

  const href = (over = {}) => {
    const p = { from, to, dir, store, q: term, ...over }
    const qs = new URLSearchParams(Object.entries(p).filter(([, v]) => v != null && v !== '')).toString()
    return `/production/fg/moves${qs ? `?${qs}` : ''}`
  }
  const backUrl = href()

  const heading = dir === 'in' ? 'FG Inwards' : dir === 'out' ? 'FG Outwards' : 'FG Inwards & Outwards'
  const headIcon = dir === 'in' ? 'ph-sign-in' : dir === 'out' ? 'ph-sign-out' : 'ph-arrows-left-right'

  return (
    <>
      <ProdTabs tab="fg" missing={missing} />

      {error && !missing && (
        <div className="banner error">
          <i className="ph ph-warning-circle" />Couldn&apos;t load the FG movements. Press Refresh to try again.
        </div>
      )}

      <div className="card">
        <div className="tbl-top f-wrap gap-12">
          <div className="d-flex ai-c gap-8 f-wrap">
            <IntentLink href="/production/fg" className="btn btn-ghost btn-sm" title="Back to Finished goods">
              <LinkBusy /><i className="ph ph-arrow-left" />Back
            </IntentLink>
            <h2 className="tbl-ttl m-0">
              <i className={`ph ${headIcon}`} />{heading}
              <span className="badge b-none">{rows.length}</span>
            </h2>
            {inPcs > 0 && (
              <span className="badge b-ok fw6">+{qty(inPcs)} pcs · {money(inM2)} M² in</span>
            )}
            {outPcs > 0 && (
              <span className="badge b-bad fw6">−{qty(outPcs)} pcs · {money(outM2)} M² out</span>
            )}
          </div>

          <div className="d-flex ai-c gap-8 f-wrap">
            <FgMoveModal
              kind="in"
              fgStores={fgStores}
              fgMaterials={fgMaterials}
              back={backUrl}
              btnClass={dir === 'in' ? 'btn btn-primary btn-sm' : undefined}
            />
            <FgMoveModal
              kind="out"
              fgStores={fgStores}
              fgMaterials={fgMaterials}
              back={backUrl}
              btnClass={dir === 'out' ? 'btn btn-primary btn-sm' : undefined}
            />
          </div>
        </div>

        <form action="/production/fg/moves" method="GET" className="tbl-filters fg-filters">
          {dir && <input type="hidden" name="dir" value={dir} />}

          <nav className="tabs m-0" aria-label="Filter movement direction" style={{ display: 'inline-flex' }}>
            {[
              ['', 'All'],
              ['in', 'Inwards'],
              ['out', 'Outwards'],
            ].map(([dVal, lbl]) => (
              <IntentLink key={dVal || 'all'} href={href({ dir: dVal })} className={`tab${dir === dVal ? ' on' : ''}`}>
                {lbl}
              </IntentLink>
            ))}
          </nav>

          <FilterSelect key={store} name="store" defaultValue={store} aria-label="Filter by store" className="flt-sel">
            <option value="">All FG stores</option>
            {fgStores.map((s) => <option key={s.id} value={s.id}>{storeLabel(s)}</option>)}
          </FilterSelect>

          <div className="sw">
            <i className="ph ph-magnifying-glass" />
            <input
              key={term}
              className="tsearch"
              name="q"
              defaultValue={term}
              placeholder="Ref no, item, color or note…"
              aria-label="Search FG movements"
            />
          </div>

          <DateRange from={from} to={to} />

          {(store || term) && (
            <IntentLink href={href({ store: '', q: '' })} className="btn-link text-xs danger ml-4">
              <i className="ph ph-x" />Reset
            </IntentLink>
          )}
        </form>

        <div className="tbl-wrap">
          {rows.length > 0 ? (
            <table className="tbl">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Reference</th>
                  <th>Type</th>
                  <th>Store</th>
                  <th>Item (product + size)</th>
                  <th className="r">Pcs</th>
                  <th className="r">M²</th>
                  <th>Note / Reason</th>
                  <th>By</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const qNum = Number(r.qty) || 0
                  const isIn = qNum > 0
                  const m2 = Math.abs(qNum) * (Number(r.f?.m2_per_pc) || 0)
                  const [typeLbl, typeCls] = TYPE_META[r.ref_type] || [isIn ? 'Manual inward' : 'Manual outward', isIn ? 'b-teal' : 'b-bad']
                  return (
                    <tr key={r.id}>
                      <td className="nowrap" data-label="Date">{day(r.move_date)}</td>
                      <td className="nowrap fw6" data-label="Reference">{r.ref_no || <span className="muted">—</span>}</td>
                      <td data-label="Type"><span className={`badge ${typeCls}`}>{typeLbl}</span></td>
                      <td className="nowrap" data-label="Store">{r.s ? storeLabel(r.s) : '—'}</td>
                      <td data-label="Item">
                        <span className="mat-name">{r.f?.code || '—'}</span>
                        <span className="mat-sub">
                          {[r.f?.color_name, r.f?.b_grade && 'B-grade'].filter(Boolean).join(' · ')}
                        </span>
                      </td>
                      <td className={`num fw6${isIn ? '' : ' red'}`} style={isIn ? { color: 'var(--ok-fg)' } : undefined} data-label="Pcs">
                        {isIn ? `+${qty(qNum)}` : `−${qty(Math.abs(qNum))}`}
                      </td>
                      <td className="num" data-label="M²">{money(m2)}</td>
                      <td data-label="Note">{r.note || <span className="muted">—</span>}</td>
                      <td data-label="By">{r.by_name || <span className="muted">—</span>}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          ) : (
            <div className="empty">
              <i className={`ph ${headIcon}`} />
              <h3>No {dir === 'in' ? 'inwards' : dir === 'out' ? 'outwards' : 'FG movements'} in this period</h3>
              <p>Use + Add inward or + Add outward above, or adjust the date range and filters.</p>
            </div>
          )}
        </div>
      </div>
    </>
  )
}
