'use client'
import { Fragment, useState } from 'react'
import { Combobox } from '../ui'
import { money, qty as fmt } from '@/lib/tas'
import ActionForm from './ActionForm'
import { CURRENCIES, FX_FIXED, TAX_PRESETS, poTotals } from './po/poMoney'

const blank = () => ({ material: '', qty: '', rate: '', tax_pct: '', picks: null })

// Oldest batches first (avail is already in that order): how much of need each one gives.
function fifo(avail, need) {
  const out = {}
  let left = Number(need) || 0
  for (const b of avail) {
    if (left <= 0) break
    const take = Math.min(Number(b.qty), left)
    out[b.batch_no] = +take.toFixed(4)
    left -= take
  }
  return out
}

// PO, issue and adjustment forms: the header fields (children, from the server page) + material lines.
// rate: PO lines also take a unit price and tax %, in the currency picked above the lines (migrate-029).
// signed: adjustments may be negative (stock lost / found).
// initial: lines to start with ([{ material, qty }], e.g. a production order's raw material shortfall).
// batchPick: { store, stock } on an issue (migrate-033): each line shows the from-store's batches it takes, oldest
// first; Change lets the store set the split. A changed split is sent as that line's batches (JSON), else oldest first.
export default function LinesForm({ action, materials, rate, signed, whole, submit, title = 'Materials', initial, batchPick, children }) {
  const [lines, setLines] = useState(() => (initial?.length ? initial.map((l) => ({ ...blank(), ...l })) : [blank()]))
  const [cur, setCur] = useState('SAR')
  const [fx, setFx] = useState('')
  const byId = Object.fromEntries(materials.map((m) => [String(m.id), m]))
  const set = (i, k, v) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)))
  const options = materials.map((m) => ({ value: String(m.id), label: m.name, badge: m.code, sub: [m.category, m.uom].join(' · ') }))
  const t = rate ? poTotals({ items: lines, currency: cur, fx_rate: fx }) : null
  const pickCur = (v) => { setCur(v || 'SAR'); setFx(FX_FIXED[v] || '') }

  return (
    <ActionForm action={action} submit={submit}>
      <section className="fsec compact">{children}</section>
      <div className="card">
        <div className="tbl-top">
          <h2 className="tbl-ttl"><i className="ph ph-package" />{title}</h2>
          {rate && (
            <div className="tbl-filters">
              <div className="d-flex ai-c gap-6">
                <label htmlFor="currency" className="muted text-sm nowrap">Currency</label>
                <div style={{ width: 170 }}>
                  <Combobox id="currency" name="currency" value={cur} onChange={pickCur} required
                    options={CURRENCIES.map(([c, n]) => ({ value: c, label: c, sub: n }))} />
                </div>
              </div>
              {cur !== 'SAR' && (
                <div className="d-flex ai-c gap-6">
                  <label htmlFor="fx" className="muted text-sm nowrap">1 {cur} =</label>
                  <input id="fx" name="fx" type="number" inputMode="decimal" step="any" min={0.000001} required value={fx}
                    onChange={(e) => setFx(e.target.value)} style={{ width: 110 }} placeholder="Rate" />
                  <span className="muted text-sm">SAR</span>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="tbl-wrap">
          <table className="tbl mat-lines">
            <thead>
              <tr>
                <th>#</th><th style={{ width: rate ? '36%' : '45%' }}>{title === 'Materials' ? 'Material' : 'Item'}</th><th>Qty{signed && ' (+ in / − out)'}</th>
                {rate && <><th>Rate ({cur})</th><th>Tax %</th><th className="r">Amount ({cur})</th></>}
                <th>UoM</th><th><span className="sr-only">Remove</span></th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const amount = (Number(l.qty) || 0) * (Number(l.rate) || 0) * (1 + (Number(l.tax_pct) || 0) / 100)
                const avail = batchPick && l.material
                  ? batchPick.stock.filter((b) => String(b.store_id) === String(batchPick.store) && String(b.material_id) === l.material && Number(b.qty) > 0)
                  : []
                const split = l.picks || fifo(avail, l.qty)
                const picked = Object.values(split).reduce((t, v) => t + (Number(v) || 0), 0)
                const off = l.picks && Math.abs(picked - (Number(l.qty) || 0)) > 0.0005
                const uom = byId[l.material]?.uom || ''
                return (
                  <Fragment key={i}>
                  <tr>
                    <td className="muted" data-label="Line">{i + 1}</td>
                    <td data-label="Material">
                      <Combobox name="material" value={l.material} onChange={(v) => set(i, 'material', v)} options={options}
                        placeholder="Search code or name…" required requiredMsg="Pick a material." wide aria-label={`Material, line ${i + 1}`} />
                    </td>
                    <td data-label="Qty">
                      <input name="qty" type="number" inputMode={whole ? 'numeric' : 'decimal'} step={whole ? 1 : 'any'} min={signed ? undefined : whole ? 1 : 0.001} required value={l.qty}
                        onChange={(e) => set(i, 'qty', e.target.value)} aria-label={`Qty line ${i + 1}`} />
                    </td>
                    {rate && (
                      <>
                        <td data-label={`Rate (${cur})`}>
                          <input name="rate" type="number" inputMode="decimal" step="any" min={0} value={l.rate}
                            onChange={(e) => set(i, 'rate', e.target.value)} aria-label={`Rate line ${i + 1}`} />
                        </td>
                        <td data-label="Tax %">
                          <input name="tax" type="number" inputMode="decimal" step="any" min={0} max={100} list="tax-presets" value={l.tax_pct}
                            placeholder="0" onChange={(e) => set(i, 'tax_pct', e.target.value)} aria-label={`Tax % line ${i + 1}`} style={{ minWidth: 70 }} />
                        </td>
                        <td className="num" data-label={`Amount (${cur})`}>{amount ? money(amount) : <span className="muted">—</span>}</td>
                      </>
                    )}
                    <td className="muted nowrap" data-label="UoM">{byId[l.material]?.uom || '—'}</td>
                    <td data-label="">
                      <button type="button" className="btn-link danger" disabled={lines.length === 1} aria-label={`Remove line ${i + 1}`}
                        onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><i className="ph ph-trash" /></button>
                      {batchPick && <input type="hidden" name="batches" value={l.picks ? JSON.stringify(Object.entries(l.picks).map(([batch_no, q]) => ({ batch_no, qty: Number(q) || 0 })).filter((b) => b.qty > 0)) : ''} />}
                    </td>
                  </tr>
                  {batchPick && l.material && (
                    <tr className="batch-row">
                      <td />
                      <td colSpan={4}>
                        {!batchPick.store ? <span className="muted text-sm">Pick the From store to see its batches.</span>
                          : !avail.length ? <span className="muted text-sm">No batches with stock of this material in that store.</span>
                          : (
                            <div className="batch-pick">
                              <span className="text-xs muted">{l.picks ? 'Batches (your split)' : 'Batches, oldest first'}</span>
                              {l.picks ? avail.map((b) => (
                                <label key={b.batch_no} className="batch-chip edit">
                                  <span>{b.batch_no === 'OPENING' ? 'Opening' : b.batch_no} <span className="muted">· {fmt(b.qty)} left</span></span>
                                  <input type="number" inputMode="decimal" step="any" min={0} max={Number(b.qty)} value={l.picks[b.batch_no] ?? ''} placeholder="0"
                                    aria-label={`Take from batch ${b.batch_no}, line ${i + 1}`}
                                    onChange={(e) => set(i, 'picks', { ...l.picks, [b.batch_no]: e.target.value })} />
                                </label>
                              )) : Object.entries(split).map(([no, q]) => (
                                <span key={no} className="batch-chip">{no === 'OPENING' ? 'Opening' : no} <b>{fmt(q)}</b></span>
                              ))}
                              <span className={`text-xs${off ? ' red fw6' : ' muted'}`} role="status">
                                {fmt(picked)} / {fmt(Number(l.qty) || 0)} {uom}{off ? ' — must match' : ''}
                                {!l.picks && picked < (Number(l.qty) || 0) - 0.0005 ? ' — not enough in stock' : ''}
                              </span>
                              <button type="button" className="btn btn-ghost btn-sm" onClick={() => set(i, 'picks', l.picks ? null : fifo(avail, l.qty))}>
                                <i className={`ph ${l.picks ? 'ph-arrow-counter-clockwise' : 'ph-pencil-simple'}`} />{l.picks ? 'Oldest first' : 'Change'}
                              </button>
                            </div>
                          )}
                      </td>
                    </tr>
                  )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
          {rate && <datalist id="tax-presets">{TAX_PRESETS.map((v) => <option key={v} value={v}>{v}%</option>)}</datalist>}
        </div>
        <div className="tbl-actions-bar">
          <div className="tbl-actions-left">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setLines((ls) => [...ls, blank()])}><i className="ph ph-plus" /> Add line</button>
          </div>
          {t && t.sub > 0 && (
            <div className="text-sm r" role="status" style={{ paddingRight: 14 }}>
              Subtotal {money(t.sub)} · Tax {money(t.tax)} · <b>Total {cur} {money(t.total)}</b>
              {cur !== 'SAR' && t.fx > 0 && <span className="muted"> ≈ SAR {money(t.sar)}</span>}
            </div>
          )}
        </div>
      </div>
    </ActionForm>
  )
}
