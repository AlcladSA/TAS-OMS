'use client'
import { useState } from 'react'
import { Combobox } from '../../ui'
import ActionForm from '../../inventory/ActionForm'
import { isBad, optionsOf, specText } from '../../inventory/grn/qc'

const now = () => new Date().toTimeString().slice(0, 5)

// FM/09 (migrate-035): one timed reading (kind ONLINE, for one product of the DPR) or the DPR's final tests (FINAL).
// Panel size checks are worked out from the picked product's own thickness / width / length; red = out of spec, which
// only warns. Results go to the action as one JSON field.
export default function InspectionForm({ action, productionId, kind, checks, products = [], initial = {} }) {
  const [res, setRes] = useState(initial.results || {})
  const [item, setItem] = useState(initial.fg_item_id ? String(initial.fg_item_id) : products.length === 1 ? String(products[0].id) : '')
  const product = products.find((p) => String(p.id) === item) || {}
  const set = (code, v) => setRes((r) => ({ ...r, [code]: v }))

  return (
    <ActionForm action={action} className="insp-form" submit={{ label: kind === 'FINAL' ? 'Save final tests' : 'Save reading', icon: 'ph-check' }}>
      <input type="hidden" name="production" value={productionId} />
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="results" value={JSON.stringify(res)} />
      <div className="modal-body">
        {kind === 'ONLINE' && (
          <div className="fgrid-2 mb-16">
            <div className="fg"><label htmlFor="reading_time">Time <span className="req">*</span></label><input id="reading_time" name="reading_time" type="time" defaultValue={now()} required /></div>
            <div className="fg">
              <label htmlFor="fg_item">Shade / model</label>
              <Combobox id="fg_item" name="fg_item" value={item} onChange={(v) => setItem(v || '')} wide
                options={products.map((p) => ({ value: String(p.id), label: p.code, sub: p.color_name }))} />
            </div>
          </div>
        )}
        <div className="insp-grid">
          {checks.map((c) => {
            const v = res[c.code] ?? ''
            const red = isBad(c, product, v)
            const spec = specText(c, product)
            return (
              <div key={c.code} className="fg">
                <label htmlFor={`i-${c.code}`}>{c.name}{c.unit ? <span className="muted"> ({c.unit})</span> : ''}</label>
                {c.check_type === 'PASS_FAIL' ? (
                  <div className="qc-pf" role="group" aria-label={c.name}>
                    <button type="button" className={`btn btn-sm${v === 'PASS' ? ' btn-success' : ' btn-ghost'}`} aria-pressed={v === 'PASS'} onClick={() => set(c.code, v === 'PASS' ? '' : 'PASS')}><i className="ph ph-check" />OK</button>
                    <button type="button" className={`btn btn-sm${v === 'FAIL' ? ' btn-danger' : ' btn-ghost'}`} aria-pressed={v === 'FAIL'} onClick={() => set(c.code, v === 'FAIL' ? '' : 'FAIL')}><i className="ph ph-x" />Not OK</button>
                  </div>
                ) : c.check_type === 'CHOICE' ? (
                  <div className={red ? 'qc-bad-pick' : undefined}>
                    <Combobox id={`i-${c.code}`} value={v} onChange={(x) => set(c.code, x || '')} placeholder="Pick…" options={optionsOf(c).map((o) => ({ value: o, label: o }))} />
                  </div>
                ) : (
                  <input id={`i-${c.code}`} type={c.check_type === 'NUMBER' ? 'number' : 'text'} inputMode={c.check_type === 'NUMBER' ? 'decimal' : undefined} step="any"
                    value={v} onChange={(e) => set(c.code, e.target.value)} className={red ? 'qc-bad' : undefined} aria-invalid={red || undefined} />
                )}
                {spec && <span className="qc-spec">{spec}</span>}
              </div>
            )
          })}
        </div>
        <div className="fg mt-10"><label htmlFor="remarks">Remarks</label><input id="remarks" name="remarks" defaultValue={initial.remarks || ''} /></div>
      </div>
    </ActionForm>
  )
}
