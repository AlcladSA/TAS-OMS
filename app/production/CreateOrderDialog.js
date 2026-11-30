'use client'
import { startTransition, useActionState, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { calcDprBOM } from '@/lib/bom'
import { money, qty as fmt, splitName, today } from '@/lib/tas'
import { Combobox, RouteDialog, UnsavedGuard } from '../ui'
import { createPlan } from './actions'

const SHIFTS = { DAY: 'Day', NIGHT: 'Night' }
const storeLabel = (s) => (s ? [s.name, s.plant_code && `(${s.plant_code})`].filter(Boolean).join(' ') : '')

// Create production order: ONE product (one BOM) on one line, date and shift, with one line per customer order that
// needs it (pieces pre-filled with what each still needs) and an optional extra line for stock.
// f: the product; lines: its open customer order lines [{ id, quote_no, customer, open, planned, suggest }];
// stores / stock / materials / coreSettings: for the raw material check (BOM vs the plant's RM store today).
export default function CreateOrderDialog({ f, short = 0, lines = [], wip = [], stores = [], stock = {}, materials = [], coreSettings = [], closeHref }) {
  const [state, formAction, pending] = useActionState(createPlan, null)
  const errRef = useRef(null)
  useEffect(() => { if (state?.error) errRef.current?.focus() }, [state])

  const [line, setLine] = useState(wip.length === 1 ? String(wip[0].id) : '')
  const [qty, setQty] = useState(() => Object.fromEntries([...lines.map((ol) => [ol.id, String(ol.suggest || '')]), ['stock', lines.length ? '' : String(short || '')]]))
  const set = (k, v) => setQty((q) => ({ ...q, [k]: v }))
  const room = (ol) => Math.max(0, ol.open - ol.planned) // what this customer line still needs from production
  const over = lines.filter((ol) => Number(qty[ol.id]) > room(ol))
  const moveExtra = () => setQty((q) => {
    const n = { ...q }
    let extra = 0
    for (const ol of over) { extra += Number(q[ol.id]) - room(ol); n[ol.id] = String(room(ol)) }
    n.stock = String((Number(q.stock) || 0) + extra)
    return n
  })
  const total = [...lines.map((ol) => Number(qty[ol.id]) || 0), Number(qty.stock) || 0].reduce((a, b) => a + b, 0)

  // Raw material for the total pieces vs the plant's RM store(s) today (the line's stock may belong to other orders).
  const short_ = useMemo(() => {
    if (!total || !materials.length) return null
    const plant = wip.find((w) => String(w.id) === line)?.plant_code
    const from = stores.filter((s) => s.type === 'RM' && (!plant || s.plant_code === plant)).map((s) => s.id)
    return calcDprBOM([{ fg_item: f, good_qty: total }], coreSettings, materials).map((b) => {
      const have = b.material_id ? from.reduce((n, id) => n + (Number(stock[id]?.[b.material_id]) || 0), 0) : 0
      return { ...b, short: Math.round(Math.max(0, b.system_qty - have) * 10) / 10 }
    }).filter((b) => b.short > 0 || !b.material_id)
  }, [total, line, f, materials, coreSettings, stores, stock, wip])

  const submit = (e) => {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    startTransition(() => formAction(fd))
  }
  const footer = (
    <button type="submit" form="po-form" className="btn btn-primary" disabled={pending || !total}>
      {pending ? <span className="spin" /> : <i className="ph ph-calendar-check" />}
      {pending ? 'Creating…' : `Create production order${total ? ` (${fmt(total)} pcs)` : ''}`}
    </button>
  )

  return (
    <RouteDialog icon="ph-calendar-plus" title="Create production order" footer={footer} closeHref={closeHref}>
      <form id="po-form" onSubmit={submit}>
        {/* Where to land after saving: back on To make (the list it was opened from). */}
        <input type="hidden" name="back" value={closeHref} />
        <UnsavedGuard />
        {state?.error && <div ref={errRef} tabIndex={-1} role="alert" className="banner error shake mb-14"><i className="ph ph-warning-circle" /><span><b>Not saved.</b> {state.error}</span></div>}

        <div className="mb-14">
          <div className="mat-name">{f.code}</div>
          <div className="mat-sub">{[f.color_name, `${money(f.m2_per_pc)} M2 / pc`].filter(Boolean).join(' · ')}{short > 0 && <> · <b className="red">{fmt(short)} pcs still to make</b></>}</div>
        </div>

        <div className="fgrid-4">
          <div className="fg">
            <label htmlFor="po-line">Production line <span className="req">*</span></label>
            <Combobox id="po-line" name="line" value={line} onChange={setLine} placeholder="Select line…" required requiredMsg="Choose a production line."
              options={wip.map((x) => ({ value: String(x.id), label: storeLabel(x), badge: x.type }))} />
          </div>
          <div className="fg"><label htmlFor="po-date">Date</label><input id="po-date" name="date" type="date" defaultValue={today()} required /></div>
          <div className="fg">
            <label htmlFor="po-shift">Shift</label>
            <Combobox id="po-shift" name="shift" defaultValue="DAY" required options={Object.entries(SHIFTS).map(([k, l]) => ({ value: k, label: l }))} />
          </div>
          <div className="fg"><label htmlFor="po-notes">Notes (printed as REMARK)</label><input id="po-notes" name="notes" placeholder="Coil change, priority…" /></div>
        </div>

        <div className="tbl-wrap mt-16">
          <table className="tbl">
            <thead><tr><th>Customer order</th><th className="r">Still needs</th><th style={{ width: 110 }}>Make (pcs)</th><th>Remark</th></tr></thead>
            <tbody>
              {lines.map((ol) => (
                <tr key={ol.id} className={Number(qty[ol.id]) > room(ol) ? 'variance-alert' : undefined}>
                  <td data-label="Customer order">
                    <input type="hidden" name="row" value={`oi${ol.id}`} />
                    <input type="hidden" name={`item_oi${ol.id}`} value={f.id} />
                    <input type="hidden" name={`oi_oi${ol.id}`} value={ol.id} />
                    <b>{ol.quote_no}</b><span className="mat-sub">{splitName(ol.customer).en}</span>
                  </td>
                  <td className="num" data-label="Still needs">
                    {fmt(room(ol))}
                    {ol.planned > 0 && <span className="mat-sub">{fmt(ol.planned)} already in production</span>}
                  </td>
                  <td data-label="Make (pcs)">
                    <input name={`qty_oi${ol.id}`} type="number" inputMode="numeric" min={0} step={1} value={qty[ol.id] ?? ''} onChange={(e) => set(ol.id, e.target.value)}
                      aria-label={`Pieces for ${ol.quote_no}`} style={{ width: 90, textAlign: 'right' }} />
                  </td>
                  <td data-label="Remark"><input name={`remark_oi${ol.id}`} maxLength={60} placeholder="e.g. ECO" aria-label={`Remark for ${ol.quote_no}`} /></td>
                </tr>
              ))}
              <tr>
                <td data-label="Customer order">
                  <input type="hidden" name="row" value="stock" />
                  <input type="hidden" name="item_stock" value={f.id} />
                  <input type="hidden" name="oi_stock" value="" />
                  <span className="fw6">Extra for stock</span><span className="mat-sub">No customer order</span>
                </td>
                <td className="num muted" data-label="Still needs">—</td>
                <td data-label="Make (pcs)">
                  <input name="qty_stock" type="number" inputMode="numeric" min={0} step={1} value={qty.stock ?? ''} onChange={(e) => set('stock', e.target.value)}
                    aria-label="Extra pieces for stock" style={{ width: 90, textAlign: 'right' }} />
                </td>
                <td data-label="Remark"><input name="remark_stock" maxLength={60} placeholder="e.g. buffer" aria-label="Remark for stock" /></td>
              </tr>
            </tbody>
          </table>
        </div>

        {over.length > 0 && (
          <div className="banner warn mt-10">
            <i className="ph ph-warning" />
            <span>
              {over.map((ol) => `${ol.quote_no} needs ${fmt(room(ol))}, ${fmt(Number(qty[ol.id]))} entered`).join(' · ')}.{' '}
              <button type="button" className="btn btn-ghost btn-sm" onClick={moveExtra}>Move the extra to stock</button>
            </span>
          </div>
        )}

        {short_ && (
          <div className="mt-14 text-sm">
            {short_.length ? (
              <>
                <span className="badge b-bad"><i className="ph ph-warning" />{short_.length} material{short_.length > 1 ? 's' : ''} short</span>{' '}
                <span className="muted">{short_.map((b) => (b.material_id ? `${b.material_name} ${fmt(b.short)} ${b.uom}` : `${b.layer_name} (not in Materials)`)).join(' · ')}</span>{' '}
                {short_.some((b) => b.material_id) && (
                  <Link prefetch={false} href={`/inventory/po?new=1&lines=${short_.filter((b) => b.material_id).map((b) => `${b.material_id}:${b.short}`).join(',')}`}>Raise PO</Link>
                )}
              </>
            ) : <span className="badge b-ok"><i className="ph ph-check" />All raw material available in the RM store</span>}
          </div>
        )}
      </form>
    </RouteDialog>
  )
}
