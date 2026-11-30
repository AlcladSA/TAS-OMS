'use client'
import { useState } from 'react'
import { Combobox } from '../../../ui'
import ActionForm from '../../../inventory/ActionForm'
import { money, today } from '@/lib/tas'

// Cut B-grade sheets to another size. sheets = [{ key, store, id, code, color, width, length, m2, stock, grade }] (B-grade stock
// per FG store). The offcut (sheets' m2 − pieces' m2) is worked out as you type and goes to the Scrap Yard as rejects.
export default function CutForm({ action, stores, sheets, widths, lengths }) {
  const [store, setStore] = useState(stores.length === 1 ? String(stores[0].id) : '')
  const [item, setItem] = useState('')
  const [f, setF] = useState({ sheets: '', width: '', length: '', pieces: '' })
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }))
  const here = sheets.filter((s) => String(s.store) === store)
  const s = here.find((x) => String(x.id) === item)
  const n = { sheets: +f.sheets || 0, w: +f.width || 0, l: +f.length || 0, pieces: +f.pieces || 0 }
  const inM2 = s ? n.sheets * s.m2 : 0
  const outM2 = (n.pieces * n.w * n.l) / 1e6
  const off = inM2 - outM2
  const tooBig = s && (n.w > s.width || n.l > s.length)
  const ready = s && n.sheets > 0 && n.pieces > 0 && n.w > 0 && n.l > 0
  const problem = !ready ? null
    : n.sheets > s.stock ? `Only ${s.stock} sheet(s) in stock.`
      : tooBig ? `A ${n.w} × ${n.l} piece doesn't fit in a ${s.width} × ${s.length} sheet.`
        : off < -0.0005 ? `${n.pieces} pieces need more than ${n.sheets} sheet(s).` : null

  return (
    <ActionForm action={action} submit={{ label: 'Save cut', icon: 'ph-scissors', disabled: !ready || !!problem }}>
      <section className="fsec compact">
        <h2 className="fsec-ttl"><i className="ph ph-scissors" />Cut B-grade sheets to size</h2>
        <div className="fgrid-2">
          <div className="fg">
            <label htmlFor="store">FG store <span className="req">*</span></label>
            <Combobox id="store" name="store" value={store} onChange={(v) => { setStore(v); setItem('') }} required wide
              options={stores.map((x) => ({ value: String(x.id), label: x.label }))} />
          </div>
          <div className="fg"><label htmlFor="date">Date</label><input id="date" name="date" type="date" defaultValue={today()} max={today()} required /></div>
          <div className="fg full">
            <label htmlFor="item">B-grade sheet <span className="req">*</span></label>
            <Combobox id="item" name="item" value={item} onChange={(v) => { setItem(v); const x = here.find((y) => String(y.id) === v); if (x) setF((p) => ({ ...p, width: p.width || String(x.width) })) }}
              required requiredMsg="Pick the B-grade sheet." wide placeholder={here.length ? 'Search code or colour…' : 'No B-grade stock in this store'}
              options={here.map((x) => ({ value: String(x.id), label: x.code, sub: `${x.stock} pcs in stock · ${x.width} × ${x.length} mm · ${money(x.m2)} m² each`, badge: x.color }))} />
          </div>
          <div className="fg"><label htmlFor="sheets">Sheets taken <span className="req">*</span></label>
            <input id="sheets" name="sheets" type="number" inputMode="numeric" min={1} step={1} max={s?.stock} required value={f.sheets} onChange={set('sheets')} /></div>
          <div className="fg"><label htmlFor="pieces">Pieces made <span className="req">*</span></label>
            <input id="pieces" name="pieces" type="number" inputMode="numeric" min={1} step={1} required value={f.pieces} onChange={set('pieces')} /></div>
          <div className="fg"><label htmlFor="width">New width (mm) <span className="req">*</span></label>
            <input id="width" name="width" type="number" inputMode="numeric" list="cut-widths" min={1} required value={f.width} onChange={set('width')} /></div>
          <div className="fg"><label htmlFor="length">New length (mm) <span className="req">*</span></label>
            <input id="length" name="length" type="number" inputMode="numeric" list="cut-lengths" min={1} required value={f.length} onChange={set('length')} /></div>
          <div className="fg full">
            <span className="lbl">The cut pieces are</span>
            <div className="d-flex gap-16 mt-4 f-wrap">
              <label className="d-flex ai-c gap-6"><input type="radio" name="result" value="A" defaultChecked /> A-grade (the cut took the mark away)</label>
              <label className="d-flex ai-c gap-6"><input type="radio" name="result" value="B" /> Still B-grade</label>
            </div>
          </div>
          <div className="fg full"><label htmlFor="note">Note</label><input id="note" name="note" placeholder="Customer size, why it was cut…" /></div>
        </div>
        <datalist id="cut-widths">{widths.map((v) => <option key={v} value={v} />)}</datalist>
        <datalist id="cut-lengths">{lengths.map((v) => <option key={v} value={v} />)}</datalist>
        {ready && (
          <div className={`banner ${problem ? 'error' : 'info'} mt-10`} role="status">
            <i className={`ph ${problem ? 'ph-warning-circle' : 'ph-calculator'}`} />
            <span>
              {problem || <>{n.sheets} sheet(s) = <b>{money(inM2)} m²</b> · {n.pieces} pieces of {n.w} × {n.l} = <b>{money(outM2)} m²</b> · offcut <b>{money(Math.max(0, off))} m²</b>
                {off > 0.0005 && <> goes to the Scrap Yard as <b>REJ-{s.grade}</b></>}</>}
            </span>
          </div>
        )}
      </section>
    </ActionForm>
  )
}
