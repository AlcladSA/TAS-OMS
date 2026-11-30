import Link from 'next/link'
import { db, requireRole, rpcAll } from '@/lib/server'
import { invMasters, storeLabel } from '@/lib/inventory'
import { qty as fmt, today } from '@/lib/tas'
import { Combobox, LinkBusy } from '../../ui'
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

// Rejected panels (REJ-<grade>, sqm) come into the Scrap Yard by themselves from production entries and QC; this
// page strips them, regrinds the plastic back into RM, and sells scrap (migrate-025).
export default async function Scrap({ searchParams }) {
  const sp = await searchParams
  const form = FORMS[sp.do] ? sp.do : null
  const [, { missing, stores, materials }, { data: sum }, { data: docs, error }] = await Promise.all([
    requireRole('manager'),
    invMasters(),
    rpcAll('stock_summary', { p_from: today(), p_to: today(), p_plant: null, p_store: null }),
    db().from('scrap_docs').select('*, m:materials(code, name, uom)').order('id', { ascending: false }).limit(100),
  ])
  const yards = stores.filter((s) => s.type === 'SCRAP')
  const yardIds = new Set(yards.map((s) => s.id))
  const stock = (sum || []).filter((r) => yardIds.has(r.store_id) && Number(r.closing) !== 0)
    .sort((a, b) => (a.code.startsWith('REJ-') ? 0 : 1) - (b.code.startsWith('REJ-') ? 0 : 1) || a.code.localeCompare(b.code))
  const onHand = {}
  for (const r of stock) onHand[r.material_id] = (onHand[r.material_id] || 0) + Number(r.closing)

  // Outputs of strip and regrind: the + moves with the doc's number.
  const nos = (docs || []).filter((d) => d.doc_type !== 'SALE').map((d) => d.doc_no)
  const { data: outMoves } = nos.length
    ? await db().from('stock_moves').select('ref_no, qty, m:materials(code, name, uom), s:stores(name)').in('ref_no', nos).gt('qty', 0)
    : { data: [] }
  const outs = {}
  for (const o of outMoves || []) (outs[o.ref_no] ??= []).push(o)

  const scrapMats = materials.filter((m) => m.category === 'SCRAP')
  const opt = (m) => ({ value: String(m.id), label: m.name, badge: m.code, sub: `${onHand[m.id] ? fmt(onHand[m.id]) : 0} ${m.uom} in yard` })
  const byCode = (c) => String(materials.find((m) => m.code === c)?.id || '')
  const rmKg = materials.filter((m) => m.category !== 'SCRAP' && m.uom === 'KG')
  const regrindDefault = String(rmKg.find((m) => /RECYCLED GRANULE$/i.test(m.name))?.id || '')
  const rmStores = stores.filter((s) => s.type === 'RM')
  const one = (list) => (list.length === 1 ? String(list[0].id) : '')

  const yardField = (
    <div className="fg">
      <label htmlFor="store">Scrap Yard <span className="req">*</span></label>
      <Combobox id="store" name="store" defaultValue={one(yards)} required requiredMsg="Pick the Scrap Yard." wide
        options={yards.map((s) => ({ value: String(s.id), label: storeLabel(s) }))} />
    </div>
  )
  const common = (
    <>
      {yardField}
      <div className="fg"><label htmlFor="date">Date</label><input id="date" name="date" type="date" defaultValue={today()} max={today()} required /></div>
    </>
  )
  const kg = (name, label, hint) => (
    <div className="fg">
      <label htmlFor={name}>{label} <span className="req">*</span></label>
      <input id={name} name={name} type="number" inputMode="decimal" step="any" min={0.001} required placeholder={hint} />
    </div>
  )

  return (
    <>
      <InvTabs tab="scrap" missing={missing} />
      {error && <div className="banner error"><i className="ph ph-warning-circle" /><span>Run <b>migrate-025.sql</b> in Supabase first: rejects and scrap are tracked from then on.</span></div>}

      <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        {Object.entries(FORMS).map(([k, [label, icon]]) => (
          <Link key={k} prefetch={false} href={form === k ? '/inventory/scrap' : `/inventory/scrap?do=${k}`} className={`btn btn-sm ${form === k ? 'btn-primary' : 'btn-ghost'}`}>
            <LinkBusy /><i className={`ph ${icon}`} />{label}
          </Link>
        ))}
      </div>

      {form && (
        <div className="card" style={{ marginBottom: 16 }}>
          <ActionForm key={form} action={postScrapDoc} submit={{ label: `Save ${FORMS[form][0].toLowerCase()}`, icon: 'ph-check' }}>
            <section className="fsec compact">
              <h2 className="fsec-ttl"><i className={`ph ${FORMS[form][1]}`} />{FORMS[form][0]}</h2>
              <p className="muted" style={{ marginTop: -4 }}>{FORMS[form][2]}</p>
              <input type="hidden" name="type" value={form} />
              <div className="fgrid-2">
                {common}
                {form === 'STRIP' && (
                  <>
                    <div className="fg">
                      <label htmlFor="material">Rejected panels <span className="req">*</span></label>
                      <Combobox id="material" name="material" required requiredMsg="Pick the grade." wide
                        options={scrapMats.filter((m) => m.code.startsWith('REJ-')).map(opt)} placeholder="Grade…" />
                    </div>
                    {kg('qty', 'Sqm taken', 'e.g. 200')}
                    <input type="hidden" name="alu_material" value={byCode('SCRAP-ALU')} />
                    <input type="hidden" name="plastic_material" value={byCode('SCRAP-CORE')} />
                    {kg('alu_qty', 'Aluminium got (kg)', 'as weighed')}
                    {kg('plastic_qty', 'Plastic got (kg)', 'as weighed')}
                  </>
                )}
                {form === 'REGRIND' && (
                  <>
                    <div className="fg">
                      <label htmlFor="material">Plastic in <span className="req">*</span></label>
                      <Combobox id="material" name="material" defaultValue={byCode('SCRAP-CORE')} required wide
                        options={scrapMats.filter((m) => m.uom === 'KG').map(opt)} />
                    </div>
                    {kg('qty', 'Kg given for regrind', 'e.g. 200')}
                    <div className="fg">
                      <label htmlFor="regrind_material">Regrind comes back as <span className="req">*</span></label>
                      <Combobox id="regrind_material" name="regrind_material" defaultValue={regrindDefault} required wide
                        options={rmKg.map((m) => ({ value: String(m.id), label: m.name, badge: m.code }))} />
                    </div>
                    {kg('regrind_qty', 'Kg got back', 'e.g. 195')}
                    <div className="fg">
                      <label htmlFor="rm_store">Into RM store <span className="req">*</span></label>
                      <Combobox id="rm_store" name="rm_store" defaultValue={one(rmStores)} required wide
                        options={rmStores.map((s) => ({ value: String(s.id), label: storeLabel(s) }))} />
                    </div>
                  </>
                )}
                {form === 'SALE' && (
                  <>
                    <div className="fg">
                      <label htmlFor="material">Scrap sold <span className="req">*</span></label>
                      <Combobox id="material" name="material" defaultValue={byCode('SCRAP-ALU')} required wide options={scrapMats.map(opt)} />
                    </div>
                    {kg('qty', 'Quantity sold', 'kg (sqm for rejected panels)')}
                    <div className="fg"><label htmlFor="rate">Rate (SAR per unit) <span className="req">*</span></label><input id="rate" name="rate" type="number" inputMode="decimal" step="any" min={0} required /></div>
                    <div className="fg"><label htmlFor="buyer">Buyer <span className="req">*</span></label><input id="buyer" name="buyer" required /></div>
                  </>
                )}
                <div className="fg full"><label htmlFor="note">Note</label><input id="note" name="note" /></div>
              </div>
            </section>
          </ActionForm>
        </div>
      )}

      <div className="card" style={{ marginBottom: 16 }}>
        <div className="tbl-top"><h2 className="tbl-ttl"><i className="ph ph-recycle" />In the Scrap Yard <span className="badge b-none">{stock.length}</span></h2></div>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr><th>Material</th><th>Code</th><th>Store</th><th className="r">Stock</th><th>UoM</th></tr></thead>
            <tbody>
              {stock.length ? stock.map((r) => (
                <tr key={`${r.store_id}-${r.material_id}`}>
                  <td className="fw6" data-label="Material">{r.name}</td>
                  <td className="muted" data-label="Code">{r.code}</td>
                  <td data-label="Store">{r.store}</td>
                  <td className="num" data-label="Stock">{fmt(r.closing)}</td>
                  <td className="muted" data-label="UoM">{r.uom}</td>
                </tr>
              )) : <tr><td colSpan={5} className="muted">Nothing in the Scrap Yard. Rejected pieces come in by themselves from production entries and QC.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="tbl-top"><h2 className="tbl-ttl"><i className="ph ph-clock-counter-clockwise" />Strip, regrind &amp; sales <span className="badge b-none">{docs?.length ?? 0}</span></h2></div>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr><th>No</th><th>Date</th><th>Type</th><th>Out of yard</th><th>Got</th><th>Loss / amount</th><th>By</th></tr></thead>
            <tbody>
              {docs?.length ? docs.map((d) => {
                const got = outs[d.doc_no] || []
                const gotKg = got.reduce((n, o) => n + Number(o.qty), 0)
                const loss = Number(d.qty) - gotKg
                return (
                  <tr key={d.id}>
                    <td className="fw6 nowrap" data-label="No">{d.doc_no}</td>
                    <td className="nowrap" data-label="Date">{d.doc_date}</td>
                    <td data-label="Type"><span className={`badge ${TYPE_BADGE[d.doc_type]}`}>{FORMS[d.doc_type][0]}</span></td>
                    <td data-label="Out of yard">{fmt(d.qty)} {d.m?.uom} <span className="muted">{d.m?.name}</span></td>
                    <td data-label="Got">
                      {d.doc_type === 'SALE' ? <span className="muted">{d.buyer}</span>
                        : got.map((o, i) => <div key={i}>{fmt(o.qty)} {o.m?.uom} <span className="muted">{o.m?.name} · {o.s?.name}</span></div>)}
                    </td>
                    <td className="nowrap" data-label="Loss / amount">
                      {d.doc_type === 'SALE' ? <>SAR {fmt(d.amount)} <span className="muted">@ {fmt(d.rate)}</span></>
                        : d.doc_type === 'REGRIND' ? <>{fmt(loss)} kg <span className="muted">({fmt(Math.round((loss / d.qty) * 1000) / 10)}%)</span></>
                          : <>{fmt(gotKg)} kg <span className="muted">({fmt(Math.round((gotKg / d.qty) * 100) / 100)} kg/m²)</span></>}
                    </td>
                    <td className="muted" data-label="By">{d.by_name}</td>
                  </tr>
                )
              }) : <tr><td colSpan={7} className="muted">Nothing yet. Use the buttons above.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  )
}
