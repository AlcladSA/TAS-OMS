'use client'
import { startTransition, useActionState, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { calcDprBOM } from '@/lib/bom'
import { money, qty as fmt, splitName, today } from '@/lib/tas'
import { Combobox, RouteDialog, UnsavedGuard } from '../ui'
import { createPlan } from './actions'

const SHIFTS = { DAY: 'Day', NIGHT: 'Night' }
const storeLabel = (s) => (s ? [s.name, s.plant_code && `(${s.plant_code})`].filter(Boolean).join(' ') : '')

// Plan one product (Create production order) or multiple clubbed products (Make production plan) on one line,
// date and shift, with one row per customer order that needs each product plus optional extra for stock.
export default function CreateOrderDialog({ products = [], f, short = 0, lines = [], wip = [], stores = [], stock = {}, materials = [], coreSettings = [], closeHref }) {
  const list = products.length ? products : (f ? [{ f, short, lines }] : [])
  const isMulti = list.length > 1
  const [state, formAction, pending] = useActionState(createPlan, null)
  const errRef = useRef(null)
  useEffect(() => { if (state?.error) errRef.current?.focus() }, [state])

  const [line, setLine] = useState(wip.length === 1 ? String(wip[0].id) : '')
  const [qty, setQty] = useState(() => {
    const init = {}
    for (const p of list) {
      for (const ol of p.lines) init[`oi_${p.f.id}_${ol.id}`] = String(ol.suggest || '')
      init[`stock_${p.f.id}`] = p.lines.length ? '' : String(p.short || '')
    }
    return init
  })
  const [showStock, setShowStock] = useState({})
  const set = (k, v) => setQty((q) => ({ ...q, [k]: v }))
  const room = (ol) => Math.max(0, ol.open - ol.planned) // what this customer line still needs from production

  const over = list.flatMap((p) => p.lines.filter((ol) => Number(qty[`oi_${p.f.id}_${ol.id}`]) > room(ol)).map((ol) => ({ p, ol })))
  const moveExtra = () => {
    const reveal = {}
    setQty((q) => {
      const n = { ...q }
      for (const { p, ol } of over) {
        const key = `oi_${p.f.id}_${ol.id}`
        const sKey = `stock_${p.f.id}`
        const extra = Number(q[key]) - room(ol)
        n[key] = String(room(ol))
        n[sKey] = String((Number(n[sKey]) || 0) + extra)
        reveal[p.f.id] = true
      }
      return n
    })
    setShowStock((s) => ({ ...s, ...reveal }))
  }

  const prodTotal = (p) => [
    ...p.lines.map((ol) => Number(qty[`oi_${p.f.id}_${ol.id}`]) || 0),
    Number(qty[`stock_${p.f.id}`]) || 0,
  ].reduce((a, b) => a + b, 0)
  const plannedProds = list.filter((p) => prodTotal(p) > 0)
  const total = list.reduce((n, p) => n + prodTotal(p), 0)
  const totalShort = list.reduce((n, p) => n + (Number(p.short) || 0), 0)
  const totalM2 = list.reduce((n, p) => n + prodTotal(p) * (Number(p.f?.m2_per_pc) || 0), 0)

  // Raw material for all planned pieces combined vs the plant's RM store(s) today.
  const short_ = useMemo(() => {
    if (!total || !materials.length) return null
    const plant = wip.find((w) => String(w.id) === line)?.plant_code
    const from = stores.filter((s) => s.type === 'RM' && (!plant || s.plant_code === plant)).map((s) => s.id)
    const bomInputs = list.map((p) => ({ fg_item: p.f, good_qty: prodTotal(p) })).filter((x) => x.good_qty > 0)
    if (!bomInputs.length) return null
    return calcDprBOM(bomInputs, coreSettings, materials).map((b) => {
      const have = b.material_id ? from.reduce((n, id) => n + (Number(stock[id]?.[b.material_id]) || 0), 0) : 0
      return { ...b, short: Math.round(Math.max(0, b.system_qty - have) * 10) / 10 }
    }).filter((b) => b.short > 0 || !b.material_id)
  }, [total, line, list, materials, coreSettings, stores, stock, wip, qty])

  const submit = (e) => {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    startTransition(() => formAction(fd))
  }
  const footer = (
    <button type="submit" form="po-form" className="btn btn-primary" disabled={pending || !total}>
      {pending ? <span className="spin" /> : <i className="ph ph-calendar-check" />}
      {pending
        ? 'Creating…'
        : isMulti
          ? `Make production plan${total ? ` (${fmt(total)} pcs · ${plannedProds.length} ${plannedProds.length === 1 ? 'order' : 'orders'})` : ''}`
          : `Create production order${total ? ` (${fmt(total)} pcs)` : ''}`}
    </button>
  )

  const single = list[0]?.f

  return (
    <RouteDialog icon={isMulti ? 'ph-calendar-check' : 'ph-calendar-plus'} title={isMulti ? `Make production plan (${list.length} products)` : 'Create production order'} footer={footer} closeHref={closeHref}>
      <form id="po-form" onSubmit={submit}>
        {/* Where to land after saving: back on To make (the list it was opened from). */}
        <input type="hidden" name="back" value={closeHref} />
        <UnsavedGuard />
        {state?.error && <div ref={errRef} tabIndex={-1} role="alert" className="banner error shake mb-14"><i className="ph ph-warning-circle" /><span><b>Not saved.</b> {state.error}</span></div>}

        <div className="mb-14">
          {!isMulti && single ? (
            <>
              <div className="mat-name">{single.code}</div>
              <div className="mat-sub">{[single.color_name, `${money(single.m2_per_pc)} M2 / pc`].filter(Boolean).join(' · ')}{totalShort > 0 && <> · <b className="red">{fmt(totalShort)} pcs still to make</b></>}</div>
            </>
          ) : (
            <>
              <div className="mat-name">{list.length} products clubbed into one production plan</div>
              <div className="mat-sub">
                {fmt(total)} pcs planned ({money(totalM2)} M2){totalShort > 0 && <> · <b className="red">{fmt(totalShort)} pcs still to make</b></>} · Creates one linked order per product on the selected line, date &amp; shift.
              </div>
            </>
          )}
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
              {list.map((p) => {
                const stockKey = `stock_${p.f.id}`
                const stockOpen = !isMulti || !p.lines.length || Boolean(showStock[p.f.id]) || Boolean(qty[stockKey])
                return (
                  <FragmentGroup
                    key={p.f.id}
                    p={p}
                    isMulti={isMulti}
                    stockOpen={stockOpen}
                    onOpenStock={() => setShowStock((s) => ({ ...s, [p.f.id]: true }))}
                    qty={qty}
                    set={set}
                    room={room}
                  />
                )
              })}
            </tbody>
          </table>
        </div>

        {over.length > 0 && (
          <div className="banner warn mt-10">
            <i className="ph ph-warning" />
            <span>
              {over.map(({ p, ol }) => `${isMulti ? `${p.f.code} · ` : ''}${ol.quote_no} needs ${fmt(room(ol))}, ${fmt(Number(qty[`oi_${p.f.id}_${ol.id}`]))} entered`).join(' · ')}.{' '}
              <button type="button" className="btn btn-ghost btn-sm" onClick={moveExtra}>Move the extra to stock</button>
            </span>
          </div>
        )}

        {short_ && (
          <div className="mt-14 text-sm">
            {short_.length ? (
              <>
                <span className="badge b-bad"><i className="ph ph-warning" />{short_.length} material{short_.length > 1 ? 's' : ''} short</span>{' '}
                <span className="muted">{short_.map((b) => (b.material_id ? `${b.material_code} ${b.material_name} ${fmt(b.short)} ${b.uom}` : `${b.layer_name} (not in Materials)`)).join(' · ')}</span>{' '}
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

function FragmentGroup({ p, isMulti, stockOpen, onOpenStock, qty, set, room }) {
  const sKey = `stock_${p.f.id}`
  return (
    <>
      {isMulti && (
        <tr className="grp">
          <td colSpan={4} style={{ textAlign: 'left' }}>
            <div className="grp-row" style={{ width: '100%' }}>
              <div>
                <span className="fw6">{p.f.code}</span>
                {p.f.color_name && <span className="muted text-xs ml-6">· {p.f.color_name}</span>}
                {p.short > 0 && <span className="badge b-bad ml-6">{fmt(p.short)} pcs short</span>}
              </div>
              {!stockOpen && (
                <div className="row-acts">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={onOpenStock}>
                    <i className="ph ph-plus" />Extra for stock
                  </button>
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
      {p.lines.map((ol) => {
        const key = `oi_${p.f.id}_${ol.id}`
        return (
          <tr key={key} className={Number(qty[key]) > room(ol) ? 'variance-alert' : undefined}>
            <td data-label="Customer order">
              <input type="hidden" name="row" value={key} />
              <input type="hidden" name={`item_${key}`} value={p.f.id} />
              <input type="hidden" name={`oi_${key}`} value={ol.id} />
              <b>{ol.quote_no}</b><span className="mat-sub">{splitName(ol.customer).en}</span>
            </td>
            <td className="num" data-label="Still needs">
              {fmt(room(ol))}
              {ol.planned > 0 && <span className="mat-sub">{fmt(ol.planned)} already in production</span>}
            </td>
            <td data-label="Make (pcs)">
              <input name={`qty_${key}`} type="number" inputMode="numeric" min={0} step={1} value={qty[key] ?? ''} onChange={(e) => set(key, e.target.value)}
                aria-label={`Pieces for ${ol.quote_no}`} style={{ width: 90, textAlign: 'right' }} />
            </td>
            <td data-label="Remark"><input name={`remark_${key}`} maxLength={60} placeholder="e.g. ECO" aria-label={`Remark for ${ol.quote_no}`} /></td>
          </tr>
        )
      })}
      {stockOpen && (
        <tr>
          <td data-label="Customer order">
            <input type="hidden" name="row" value={sKey} />
            <input type="hidden" name={`item_${sKey}`} value={p.f.id} />
            <input type="hidden" name={`oi_${sKey}`} value="" />
            <span className="fw6">Extra for stock</span><span className="mat-sub">No customer order</span>
          </td>
          <td className="num muted" data-label="Still needs">—</td>
          <td data-label="Make (pcs)">
            <input name={`qty_${sKey}`} type="number" inputMode="numeric" min={0} step={1} value={qty[sKey] ?? ''} onChange={(e) => set(sKey, e.target.value)}
              aria-label={`Extra pieces for ${p.f.code}`} style={{ width: 90, textAlign: 'right' }} />
          </td>
          <td data-label="Remark"><input name={`remark_${sKey}`} maxLength={60} placeholder="e.g. buffer" aria-label={`Remark for ${p.f.code} stock`} /></td>
        </tr>
      )}
    </>
  )
}
