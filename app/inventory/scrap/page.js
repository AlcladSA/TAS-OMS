import { db, requireRole, rpcAll } from '@/lib/server'
import { invMasters, storeLabel } from '@/lib/inventory'
import { day, money, qty as fmt, today } from '@/lib/tas'
import { Combobox, DateRange, IntentLink, Modal } from '../../ui'
import { postScrapDoc } from '../actions'
import ActionForm from '../ActionForm'
import InvTabs from '../InvTabs'

export const metadata = { title: 'Rejects & Scrap' }

const FORMS = {
  STRIP: ['Strip rejects', 'ph-scissors', 'Rejected panels (sqm) out, aluminium and plastic (kg, as weighed) in.'],
  REGRIND: ['Regrind', 'ph-recycle', 'Plastic out of the Scrap Yard, regrind into the RM store, to be used again as core.'],
  SALE: ['Scrap sale', 'ph-coins', 'Scrap out to a buyer at a rate per unit.'],
}
const TYPE_BADGE = { STRIP: 'b-info', REGRIND: 'b-teal', SALE: 'b-ok' }
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '')

// Rejected panels (REJ-<grade>, sqm) come into the Scrap Yard by themselves from production entries and QC; this
// page strips them, regrinds the plastic back into RM, and sells scrap (migrate-025).
export default async function Scrap({ searchParams }) {
  const sp = await searchParams
  const form = FORMS[sp.do] ? sp.do : null
  const to = isDay(sp.to) ? sp.to : today()
  const from = isDay(sp.from) && sp.from <= to ? sp.from : `${to.slice(0, 8)}01`
  const docType = FORMS[sp.type] ? sp.type : ''
  const term = String(sp.q || '').trim()

  let docsQuery = db().from('scrap_docs')
    .select('*, m:materials(code, name, uom)')
    .gte('doc_date', from)
    .lte('doc_date', to)
    .order('doc_date', { ascending: false })
    .order('id', { ascending: false })
    .limit(200)
  if (docType) docsQuery = docsQuery.eq('doc_type', docType)

  const [, { missing, stores, materials }, { data: sum }, { data: rawDocs, error }] = await Promise.all([
    requireRole('manager'),
    invMasters(),
    rpcAll('stock_summary', { p_from: from, p_to: to, p_plant: null, p_store: null }),
    docsQuery,
  ])

  const yards = stores.filter((s) => s.type === 'SCRAP')
  const yardIds = new Set(yards.map((s) => s.id))
  const stock = (sum || [])
    .filter((r) => yardIds.has(r.store_id) && (Number(r.closing) !== 0 || Number(r.inward) !== 0 || Number(r.outward) !== 0))
    .sort((a, b) => (a.code.startsWith('REJ-') ? 0 : 1) - (b.code.startsWith('REJ-') ? 0 : 1) || a.code.localeCompare(b.code))
  const onHand = {}
  for (const r of stock) onHand[r.material_id] = (onHand[r.material_id] || 0) + Number(r.closing)

  const panelM2 = stock.reduce((n, r) => n + (r.uom === 'M2' ? Number(r.closing) || 0 : 0), 0)
  const scrapKg = stock.reduce((n, r) => n + (r.uom === 'KG' ? Number(r.closing) || 0 : 0), 0)

  // Outputs of strip and regrind: the + moves with the doc's number.
  const allDocs = rawDocs || []
  const nos = allDocs.filter((d) => d.doc_type !== 'SALE').map((d) => d.doc_no)
  const { data: outMoves } = nos.length
    ? await db().from('stock_moves').select('ref_no, qty, m:materials(code, name, uom), s:stores(name)').in('ref_no', nos).gt('qty', 0)
    : { data: [] }
  const outs = {}
  for (const o of outMoves || []) (outs[o.ref_no] ??= []).push(o)

  const t = term.toLowerCase()
  const docs = allDocs.filter((d) => {
    if (!t) return true
    const gotText = (outs[d.doc_no] || []).map((o) => `${o.m?.name || ''} ${o.s?.name || ''}`).join(' ')
    return `${d.doc_no} ${d.m?.name || ''} ${d.m?.code || ''} ${d.buyer || ''} ${d.note || ''} ${d.by_name || ''} ${gotText}`.toLowerCase().includes(t)
  })
  const salesSar = docs.reduce((n, d) => n + (d.doc_type === 'SALE' ? Number(d.amount) || 0 : 0), 0)

  const scrapMats = materials.filter((m) => m.category === 'SCRAP')
  const opt = (m) => ({ value: String(m.id), label: m.name, badge: m.code, sub: `${onHand[m.id] ? fmt(onHand[m.id]) : 0} ${m.uom} in yard` })
  const byCode = (c) => String(materials.find((m) => m.code === c)?.id || '')
  const rmKg = materials.filter((m) => m.category !== 'SCRAP' && m.uom === 'KG')
  const regrindDefault = String(rmKg.find((m) => /RECYCLED GRANULE$/i.test(m.name))?.id || '')
  const rmStores = stores.filter((s) => s.type === 'RM')
  const one = (list) => (list.length === 1 ? String(list[0].id) : '')

  const href = (over = {}) => {
    const p = { from, to, type: docType, q: term, ...over }
    const qs = new URLSearchParams(Object.entries(p).filter(([, v]) => v != null && v !== '')).toString()
    return `/inventory/scrap${qs ? `?${qs}` : ''}`
  }

  const numIn = (idPrefix, name, label, hint) => (
    <div className="fg">
      <label htmlFor={`${idPrefix}-${name}`}>{label} <span className="req">*</span></label>
      <input id={`${idPrefix}-${name}`} name={name} type="number" inputMode="decimal" step="any" min={0.001} required placeholder={hint} />
    </div>
  )

  return (
    <>
      <InvTabs tab="scrap" missing={missing} />
      {error && (
        <div className="banner error mb-16">
          <i className="ph ph-warning-circle" />
          <span>Run <b>migrate-025.sql</b> in Supabase first: rejects and scrap are tracked from then on.</span>
        </div>
      )}

      {/* 1. In the Scrap Yard stock card */}
      <div className="card mb-16">
        <div className="tbl-top f-wrap gap-12">
          <div className="d-flex ai-c gap-8 f-wrap">
            <h2 className="tbl-ttl m-0">
              <i className="ph ph-recycle" />In the Scrap Yard
              <span className="badge b-none">{stock.length}</span>
            </h2>
            {panelM2 > 0 && <span className="badge b-warn fw6">{fmt(panelM2)} M² panels</span>}
            {scrapKg > 0 && <span className="badge b-blue fw6">{fmt(scrapKg)} kg scrap</span>}
          </div>

          <div className="d-flex ai-c gap-8 f-wrap">
            {Object.entries(FORMS).map(([k, [label, icon, desc]]) => {
              const idp = k.toLowerCase()
              return (
                <Modal
                  key={k}
                  title={label}
                  icon={icon}
                  label={label}
                  btnIcon={icon}
                  btnClass={k === 'SALE' ? 'btn btn-primary btn-sm' : 'btn btn-ghost btn-sm'}
                  size="large"
                  defaultOpen={form === k}
                >
                  <div className="modal-body">
                    <ActionForm action={postScrapDoc} submit={{ label: `Save ${label.toLowerCase()}`, icon: 'ph-check' }}>
                      <p className="muted text-sm mb-12">{desc}</p>
                      <input type="hidden" name="type" value={k} />
                      <div className="fgrid-2">
                        <div className="fg">
                          <label htmlFor={`${idp}-store`}>Scrap Yard <span className="req">*</span></label>
                          <Combobox
                            id={`${idp}-store`}
                            name="store"
                            defaultValue={one(yards)}
                            required
                            requiredMsg="Pick the Scrap Yard."
                            wide
                            options={yards.map((s) => ({ value: String(s.id), label: storeLabel(s) }))}
                          />
                        </div>
                        <div className="fg">
                          <label htmlFor={`${idp}-date`}>Date</label>
                          <input id={`${idp}-date`} name="date" type="date" defaultValue={today()} max={today()} required />
                        </div>

                        {k === 'STRIP' && (
                          <>
                            <div className="fg">
                              <label htmlFor={`${idp}-material`}>Rejected panels <span className="req">*</span></label>
                              <Combobox
                                id={`${idp}-material`}
                                name="material"
                                required
                                requiredMsg="Pick the grade."
                                wide
                                options={scrapMats.filter((m) => m.code.startsWith('REJ-')).map(opt)}
                                placeholder="Grade…"
                              />
                            </div>
                            {numIn(idp, 'qty', 'Sqm taken', 'e.g. 200')}
                            <input type="hidden" name="alu_material" value={byCode('SCRAP-ALU')} />
                            <input type="hidden" name="plastic_material" value={byCode('SCRAP-CORE')} />
                            {numIn(idp, 'alu_qty', 'Aluminium got (kg)', 'as weighed')}
                            {numIn(idp, 'plastic_qty', 'Plastic got (kg)', 'as weighed')}
                          </>
                        )}

                        {k === 'REGRIND' && (
                          <>
                            <div className="fg">
                              <label htmlFor={`${idp}-material`}>Plastic in <span className="req">*</span></label>
                              <Combobox
                                id={`${idp}-material`}
                                name="material"
                                defaultValue={byCode('SCRAP-CORE')}
                                required
                                wide
                                options={scrapMats.filter((m) => m.uom === 'KG').map(opt)}
                              />
                            </div>
                            {numIn(idp, 'qty', 'Kg given for regrind', 'e.g. 200')}
                            <div className="fg">
                              <label htmlFor={`${idp}-regrind_material`}>Regrind comes back as <span className="req">*</span></label>
                              <Combobox
                                id={`${idp}-regrind_material`}
                                name="regrind_material"
                                defaultValue={regrindDefault}
                                required
                                wide
                                options={rmKg.map((m) => ({ value: String(m.id), label: m.name, badge: m.code }))}
                              />
                            </div>
                            {numIn(idp, 'regrind_qty', 'Kg got back', 'e.g. 195')}
                            <div className="fg">
                              <label htmlFor={`${idp}-rm_store`}>Into RM store <span className="req">*</span></label>
                              <Combobox
                                id={`${idp}-rm_store`}
                                name="rm_store"
                                defaultValue={one(rmStores)}
                                required
                                wide
                                options={rmStores.map((s) => ({ value: String(s.id), label: storeLabel(s) }))}
                              />
                            </div>
                          </>
                        )}

                        {k === 'SALE' && (
                          <>
                            <div className="fg">
                              <label htmlFor={`${idp}-material`}>Scrap sold <span className="req">*</span></label>
                              <Combobox
                                id={`${idp}-material`}
                                name="material"
                                defaultValue={byCode('SCRAP-ALU')}
                                required
                                wide
                                options={scrapMats.map(opt)}
                              />
                            </div>
                            {numIn(idp, 'qty', 'Quantity sold', 'kg (sqm for rejected panels)')}
                            <div className="fg">
                              <label htmlFor={`${idp}-rate`}>Rate (SAR per unit) <span className="req">*</span></label>
                              <input id={`${idp}-rate`} name="rate" type="number" inputMode="decimal" step="any" min={0} required />
                            </div>
                            <div className="fg">
                              <label htmlFor={`${idp}-buyer`}>Buyer <span className="req">*</span></label>
                              <input id={`${idp}-buyer`} name="buyer" required />
                            </div>
                          </>
                        )}

                        <div className="fg full">
                          <label htmlFor={`${idp}-note`}>Note</label>
                          <input id={`${idp}-note`} name="note" placeholder="Optional note…" />
                        </div>
                      </div>
                    </ActionForm>
                  </div>
                </Modal>
              )
            })}
          </div>
        </div>

        <div className="tbl-wrap">
          {stock.length > 0 ? (
            <table className="tbl">
              <thead>
                <tr>
                  <th>Store</th>
                  <th>Material</th>
                  <th>UoM</th>
                  <th className="r">Opening</th>
                  <th className="r">In</th>
                  <th className="r">Out</th>
                  <th className="r">Stock</th>
                </tr>
              </thead>
              <tbody>
                {stock.map((r) => (
                  <tr key={`${r.store_id}-${r.material_id}`}>
                    <td className="nowrap" data-label="Store">{r.store} <span className="muted">{r.plant_code}</span></td>
                    <td data-label="Material">
                      <span className="mat-name">{r.name}</span>
                      <span className="mat-sub">{r.code}</span>
                    </td>
                    <td className="muted" data-label="UoM">{r.uom}</td>
                    <td className="num" data-label="Opening">{fmt(r.opening)}</td>
                    <td className="num" data-label="In">{Number(r.inward) ? fmt(r.inward) : <span className="muted">0</span>}</td>
                    <td className="num" data-label="Out">{Number(r.outward) ? fmt(r.outward) : <span className="muted">0</span>}</td>
                    <td className="num fw6" data-label="Stock">{fmt(r.closing)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="empty">
              <i className="ph ph-recycle" />
              <h3>Nothing in the Scrap Yard</h3>
              <p>Rejected pieces come in by themselves from production entries and QC.</p>
            </div>
          )}
        </div>
      </div>

      {/* 2. Strip, regrind & sales ledger card */}
      <div className="card">
        <div className="tbl-top f-wrap gap-12">
          <div className="d-flex ai-c gap-8 f-wrap">
            <h2 className="tbl-ttl m-0">
              <i className="ph ph-clock-counter-clockwise" />Strip, regrind &amp; sales
              <span className="badge b-none">{docs.length}</span>
            </h2>
            {salesSar > 0 && <span className="badge b-ok fw6">Sales: SAR {money(salesSar)}</span>}
          </div>
        </div>

        <form action="/inventory/scrap" method="GET" className="tbl-filters fg-filters">
          {docType && <input type="hidden" name="type" value={docType} />}

          <nav className="tabs m-0" aria-label="Filter scrap operations" style={{ display: 'inline-flex' }}>
            {[
              ['', 'All'],
              ['STRIP', 'Strip rejects'],
              ['REGRIND', 'Regrind'],
              ['SALE', 'Scrap sale'],
            ].map(([tVal, lbl]) => (
              <IntentLink key={tVal || 'all'} href={href({ type: tVal })} className={`tab${docType === tVal ? ' on' : ''}`}>
                {lbl}
              </IntentLink>
            ))}
          </nav>

          <div className="sw">
            <i className="ph ph-magnifying-glass" />
            <input
              key={term}
              className="tsearch"
              name="q"
              defaultValue={term}
              placeholder="Doc no, material, buyer or by…"
              aria-label="Search scrap records"
            />
          </div>

          <DateRange from={from} to={to} />

          {(docType || term) && (
            <IntentLink href={href({ type: '', q: '' })} className="btn-link text-xs danger ml-4">
              <i className="ph ph-x" />Reset
            </IntentLink>
          )}
        </form>

        <div className="tbl-wrap">
          {docs.length > 0 ? (
            <table className="tbl">
              <thead>
                <tr>
                  <th>No</th>
                  <th>Date</th>
                  <th>Type</th>
                  <th>Out of yard</th>
                  <th>Got</th>
                  <th className="r">Loss / amount</th>
                  <th>By</th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => {
                  const got = outs[d.doc_no] || []
                  const gotKg = got.reduce((n, o) => n + Number(o.qty), 0)
                  const loss = Number(d.qty) - gotKg
                  return (
                    <tr key={d.id}>
                      <td className="fw6 nowrap" data-label="No">{d.doc_no}</td>
                      <td className="nowrap" data-label="Date">{day(d.doc_date)}</td>
                      <td data-label="Type"><span className={`badge ${TYPE_BADGE[d.doc_type]}`}>{FORMS[d.doc_type][0]}</span></td>
                      <td data-label="Out of yard">
                        <span className="fw6">{fmt(d.qty)} {d.m?.uom}</span>{' '}
                        <span className="muted">{d.m?.name}</span>
                        {d.note && <span className="mat-sub">{d.note}</span>}
                      </td>
                      <td data-label="Got">
                        {d.doc_type === 'SALE'
                          ? <span>{d.buyer}</span>
                          : got.length > 0
                            ? got.map((o, i) => <div key={i}><b>{fmt(o.qty)} {o.m?.uom}</b> <span className="muted">{o.m?.name} · {o.s?.name}</span></div>)
                            : <span className="muted">—</span>}
                      </td>
                      <td className="num nowrap" data-label="Loss / amount">
                        {d.doc_type === 'SALE' ? (
                          <><b>SAR {money(d.amount)}</b> <span className="muted text-xs">@ {money(d.rate)}</span></>
                        ) : d.doc_type === 'REGRIND' ? (
                          <>{fmt(loss)} kg <span className="muted text-xs">({d.qty > 0 ? fmt(Math.round((loss / d.qty) * 1000) / 10) : 0}%)</span></>
                        ) : (
                          <>{fmt(gotKg)} kg <span className="muted text-xs">({d.qty > 0 ? fmt(Math.round((gotKg / d.qty) * 100) / 100) : 0} kg/m²)</span></>
                        )}
                      </td>
                      <td className="muted" data-label="By">{d.by_name}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          ) : (
            <div className="empty">
              <i className="ph ph-clock-counter-clockwise" />
              <h3>No scrap operations in this period</h3>
              <p>Use Strip rejects, Regrind, or Scrap sale above, or adjust the date range and filters.</p>
            </div>
          )}
        </div>
      </div>
    </>
  )
}
