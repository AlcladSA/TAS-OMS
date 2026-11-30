import Link from 'next/link'
import { db, fetchAll, requireRole } from '@/lib/server'
import { invMasters, isLow, stockReport, storeLabel } from '@/lib/inventory'
import { day, plural, qty, today } from '@/lib/tas'
import { Combobox, DateRange, FileDrop, FilterSelect, IntentLink, LinkBusy, Modal, ModalFoot } from '../ui'
import { importOpening, postAdjustment } from './actions'
import LinesForm from './LinesForm'
import InvTabs from './InvTabs'

export const metadata = { title: 'RM & FG IMS' }

// Stock per store and material for a period: opening, in, out, closing. Red = below the material's min level.
export default async function Stock({ searchParams }) {
  const sp = await searchParams
  const [, { missing, plants, stores, materials }, { rows, p, error, totalCount, lowCount }, batchRows, grnBatches] = await Promise.all([
    requireRole('manager'),
    invMasters(),
    stockReport(sp),
    // Batch-wise stock (migrate-032): what is left per store + material + batch, oldest first; [] before it runs.
    fetchAll(() => db().from('batch_stock').select('*').order('first_id')).catch(() => []),
    fetchAll(() => db().from('grn_batches').select('batch_no, supplier_batch, gi:grn_items!inner(material_id, g:grns(id, grn_no))')).catch(() => []),
  ])
  const batchesOf = {}
  for (const b of batchRows) (batchesOf[`${b.store_id}-${b.material_id}`] ??= []).push(b)
  const lotOf = {}
  for (const g of grnBatches) lotOf[`${g.gi.material_id}|${g.batch_no}`] ??= { lot: g.supplier_batch, grn: g.gi.g }

  const rmStores = stores.filter((s) => s.type !== 'FG')

  const href = (params) => {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== ''))
    const qs = q.toString()
    return `/inventory${qs ? `?${qs}` : ''}`
  }

  // Preserve current filters when toggling tabs
  const baseParams = {
    from: p.from,
    to: p.to,
    plant: p.plant,
    store: p.store,
    q: p.q,
  }

  return (
    <>
      <InvTabs tab="" missing={missing} />

      {error && !missing && (
        <div className="banner error mb-16">
          <i className="ph ph-warning-circle" />
          Couldn't load the stock. Press Refresh to try again; if it keeps failing, tell the admin.
        </div>
      )}

      <div className="card">
        {/* Card Header: Outwards & Stock Actions */}
        <div className="tbl-top">
          <div className="d-flex ai-c gap-8 f-wrap">
            <IntentLink href="/inventory/issue" className="btn btn-ghost btn-sm">
              <LinkBusy /><i className="ph ph-arrows-left-right" />Outwards
            </IntentLink>
            <IntentLink href="/inventory/issue/new?back=/inventory" className="btn btn-ghost btn-sm">
              <LinkBusy /><i className="ph ph-plus" />Add outwards
            </IntentLink>
            <span className="badge b-none">{totalCount ?? rows.length} {(totalCount ?? rows.length) === 1 ? 'row' : 'rows'}</span>
          </div>

          {/* Action Links & Modals */}
          <div className="d-flex ai-c gap-8 f-wrap">
            <Link prefetch={false} href={`/production/reports?tab=consumption&from=${p.from}&to=${p.to}`} className="btn btn-ghost btn-sm" title="Day-wise raw material consumption">
              <i className="ph ph-chart-line-up" />Day-wise use
            </Link>
            <a className="btn btn-ghost btn-sm" href={`/inventory/export?${p.qs}`} title="Export CSV">
              <i className="ph ph-download-simple" />Export CSV
            </a>

            <Modal
              title="Load Raw Material Opening Stock"
              icon="ph-upload-simple"
              label="Opening stock"
              btnIcon="ph-upload-simple"
              btnClass="btn btn-ghost btn-sm"
            >
              <form action={importOpening}>
                <input type="hidden" name="back" value="/inventory" />
                <div className="modal-body">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '12px 14px', background: 'var(--fill-2)', borderRadius: 8, border: '1px solid var(--border)', marginBottom: 12 }}>
                    <div>
                      <div className="fw6 text-sm d-flex ai-c gap-6">
                        <i className="ph ph-file-arrow-down" />
                        Pre-filled Raw Materials Template
                      </div>
                      <div className="muted text-xs mt-2">
                        Contains all 2,203 active factory coils, granules &amp; films. Enter quantities and upload.
                      </div>
                    </div>
                    <a href="/inventory/export/template" download className="btn btn-secondary btn-sm f-no-shrink">
                      <i className="ph ph-file-arrow-down" />Download Template
                    </a>
                  </div>
                  <p>Save the Excel sheet as <b>CSV UTF-8</b> with the columns <b>store_code, material_code, qty</b>.</p>
                  <p className="muted">The store must exist under Settings → Stores, and the material under Settings → Materials. A store + material that already has entries is refused, so the file can't be loaded twice.</p>
                  <div className="fg">
                    <label htmlFor="rm-odate">Opening date</label>
                    <input id="rm-odate" name="date" type="date" defaultValue={today()} max={today()} required />
                  </div>
                  <FileDrop name="file" accept=".csv,text/csv" hint="CSV, max 4 MB" maxMB={4} />
                </div>
                <ModalFoot label="Load" icon="ph-upload-simple" />
              </form>
            </Modal>

            <Modal
              title="Raw Material Stock Adjustment"
              icon="ph-sliders-horizontal"
              label="Adjust stock"
              btnIcon="ph-sliders-horizontal"
              btnClass="btn btn-primary btn-sm"
              size="large"
            >
              <div className="modal-body">
                <LinesForm
                  action={postAdjustment}
                  materials={materials}
                  signed
                  title="Raw Materials & Consumables"
                  submit={{ label: 'Post adjustment', icon: 'ph-check', cls: 'btn btn-primary' }}
                >
                  <input type="hidden" name="back" value="/inventory" />
                  <div className="fgrid-2 mb-12">
                    <div className="fg">
                      <label htmlFor="adj-store">Store / Production Line <span className="req">*</span></label>
                      <Combobox
                        id="adj-store"
                        name="store"
                        defaultValue={rmStores.length === 1 ? String(rmStores[0].id) : ''}
                        placeholder="Select store or production line…"
                        required
                        requiredMsg="Choose a store."
                        wide
                        options={rmStores.map((s) => ({
                          value: String(s.id),
                          label: storeLabel(s),
                          badge: s.type,
                        }))}
                      />
                    </div>
                    <div className="fg"><label htmlFor="adj-date">Date</label><input id="adj-date" name="date" type="date" defaultValue={today()} max={today()} required /></div>
                    <div className="fg full"><label htmlFor="adj-reason">Reason <span className="req">*</span></label><input id="adj-reason" name="reason" required placeholder="Physical count difference, scrap correction, damaged in store…" /></div>
                  </div>
                </LinesForm>
              </div>
            </Modal>
          </div>
        </div>

        {/* Integrated Filter Strip */}
        <form action="/inventory" method="GET" className="tbl-filters fg-filters">
          {p.low && <input type="hidden" name="low" value="1" />}

          {/* Below-minimum toggle: on shows only low stock, off shows all */}
          <IntentLink
            href={href({ ...baseParams, low: p.low ? '' : '1' })}
            className={`btn btn-sm ${p.low ? 'btn-primary' : 'btn-ghost'}`}
            title={p.low ? `Showing below minimum only; show all ${totalCount ?? rows.length}` : 'Show only materials below minimum'}
          >
            <LinkBusy />
            <i className="ph ph-warning" style={{ color: !p.low && (lowCount ?? 0) > 0 ? 'var(--red)' : undefined }} />
            Below minimum
            {(lowCount ?? 0) > 0 && (
              <span className={`badge ${!p.low ? 'b-bad' : 'b-none'}`}>{lowCount}</span>
            )}
          </IntentLink>

          {/* Store Select */}
          <FilterSelect key={String(p.store || '')} name="store" defaultValue={p.store} className="flt-sel" aria-label="Filter by store">
            <option value="">All stores</option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>{storeLabel(s)}</option>
            ))}
          </FilterSelect>

          {plants.length > 1 && (
            <FilterSelect key={String(p.plant || '')} name="plant" defaultValue={p.plant} className="flt-sel" aria-label="Filter by plant">
              <option value="">All plants</option>
              {plants.map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}
            </FilterSelect>
          )}

          {/* Material Search Input */}
          <div className="sw">
            <i className="ph ph-magnifying-glass" />
            <input
              key={String(p.q || '')}
              className="tsearch"
              name="q"
              defaultValue={p.q}
              placeholder="Material code or name…"
              aria-label="Search materials"
            />
          </div>

          <DateRange from={p.from} to={p.to} />

          {(p.low || p.store || p.plant || p.q) && (
            <IntentLink href={href({ from: p.from, to: p.to })} className="btn-link text-xs danger ml-4">
              <i className="ph ph-x" />Reset
            </IntentLink>
          )}
        </form>

        {/* Table Wrap */}
        <div className="tbl-wrap">
          {rows.length > 0 ? (
            <table className="tbl">
              <thead>
                <tr>
                  <th>Store</th>
                  <th>Material</th>
                  <th>UoM</th>
                  <th className="r">Opening</th>
                  <th className="r">In</th>
                  <th className="r">Out</th>
                  <th className="r">Closing</th>
                  <th className="r">Min Level</th>
                  <th className="r">Batches</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const lowStock = isLow(r)
                  return (
                    <tr key={`${r.store_id}-${r.material_id}`}>
                      <td className="nowrap">{r.store} <span className="muted">{r.plant_code}</span></td>
                      <td data-label="Material">
                        <span className="mat-name">{r.name}</span>
                        <span className="mat-sub">{r.code} · {r.category}</span>
                      </td>
                      <td data-label="UoM">{r.uom}</td>
                      <td className="num" data-label="Opening">{qty(r.opening)}</td>
                      <td className="num" data-label="In">{Number(r.inward) ? qty(r.inward) : <span className="muted">0</span>}</td>
                      <td className="num" data-label="Out">{Number(r.outward) ? qty(r.outward) : <span className="muted">0</span>}</td>
                      <td className={`num fw6${lowStock ? ' red' : ''}`} data-label="Closing">
                        {qty(r.closing)}
                        {lowStock && <span className="badge b-bad" style={{ marginLeft: 6, fontSize: '0.75rem' }}>Low</span>}
                      </td>
                      <td className="num muted" data-label="Min level">
                        {r.min_level != null && !r.wip ? qty(r.min_level) : '—'}
                      </td>
                      <td className="r" data-label="Batches">
                        {(() => {
                          const bs = batchesOf[`${r.store_id}-${r.material_id}`] || []
                          if (!bs.length) return <span className="muted">—</span>
                          return (
                            <Modal title={`${r.name} · ${r.store}`} icon="ph-barcode" label={String(bs.length)} ariaLabel={`${plural(bs.length, 'batch', 'batches')} of ${r.name} in ${r.store}`}
                              btnIcon="ph-barcode" btnClass="btn btn-ghost btn-sm">
                              <div className="modal-body">
                                <p className="muted text-sm mb-10">Stock left per batch, oldest first: issues and production take the oldest batches first.</p>
                                <table className="tbl tbl-sm">
                                  <thead><tr><th>Batch no</th><th>Supplier lot</th><th>First in</th><th>From</th><th className="r">Qty ({r.uom})</th></tr></thead>
                                  <tbody>
                                    {bs.map((b) => {
                                      const g = lotOf[`${r.material_id}|${b.batch_no}`]
                                      return (
                                        <tr key={b.batch_no}>
                                          <td className="fw6 nowrap">{b.batch_no === 'OPENING' ? 'Opening stock' : b.batch_no}</td>
                                          <td>{g?.lot || <span className="muted">—</span>}</td>
                                          <td className="nowrap">{day(b.first_date)}</td>
                                          <td>{g?.grn ? <Link prefetch={false} className="qno" href={`/inventory/po?view_grn=${g.grn.id}`}>{g.grn.grn_no}</Link> : <span className="muted">—</span>}</td>
                                          <td className={`num fw6${Number(b.qty) < 0 ? ' red' : ''}`}>{qty(b.qty)}</td>
                                        </tr>
                                      )
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            </Modal>
                          )
                        })()}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          ) : (
            <div className="empty" style={{ padding: '52px 20px', textAlign: 'center' }}>
              <i className="ph ph-warehouse" style={{ fontSize: '2.5rem', color: 'var(--muted)', marginBottom: 10, display: 'inline-block' }} />
              <h3 style={{ margin: '0 0 6px', fontSize: '1rem', fontWeight: 700 }}>
                {p.low ? 'No low stock materials' : 'No materials found'}
              </h3>
              <p className="muted text-sm" style={{ margin: '0 auto 16px', maxWidth: 420 }}>
                {p.low ? (
                  <>All materials in this selection are currently above minimum safety stock levels.</>
                ) : p.q ? (
                  <>No materials matched &ldquo;{p.q}&rdquo;.</>
                ) : (
                  <>Stock appears once opening stock is loaded or goods pass QC.</>
                )}
              </p>
              {p.low && (
                <Link prefetch={false} href={href({ ...baseParams, low: '' })} className="btn btn-ghost btn-sm">
                  View All Materials ({totalCount ?? 0}) →
                </Link>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  )
}
