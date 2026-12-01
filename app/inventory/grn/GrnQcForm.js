'use client'
import { useState } from 'react'
import { day, qty as fmt } from '@/lib/tas'
import { Combobox } from '../../ui'
import ActionForm from '../ActionForm'
import { isBad, optionsOf, specText } from './qc'

const row = (q = '') => ({ key: Math.random().toString(36).slice(2), batch_no: '', supplier_batch: '', qty: q, rejected: '', reason: '', results: {} })

// GRN QC with assigned batches (migrate-030..032). Each received line is shared out over batches. The batch no is
// typed by the store (suggesting the material's earlier batches, prev); left blank it becomes B-<GRN no>-NN. Accepted
// quantity goes into stock under that batch. Each batch row gets its
// material's inspection-format checks, a rejected qty and a reason. Out-of-spec values turn red and only warn: the
// inspector decides what to reject. Everything goes to the action as one JSON field (batches).
export default function GrnQcForm({ action, grnId, storeName, items, checks, forms = {}, prev = {} }) {
  const [rows, setRows] = useState(() => Object.fromEntries(items.map((i) => [i.id, [row(String(i.qty))]])))
  const upd = (id, k, f) => setRows((r) => ({ ...r, [id]: r[id].map((b) => (b.key === k ? f(b) : b)) }))
  const set = (id, k, field, v) => upd(id, k, (b) => ({ ...b, [field]: v }))
  const setRes = (id, k, code, v) => upd(id, k, (b) => ({ ...b, results: { ...b.results, [code]: v } }))
  const sum = (id) => rows[id].reduce((n, b) => n + (Number(b.qty) || 0), 0)
  const payload = items.map((i) => ({
    id: i.id,
    batches: rows[i.id].map((b) => ({
      batch_no: b.batch_no.trim().toUpperCase(), supplier_batch: b.supplier_batch.trim(),
      qty: Number(b.qty) || 0, rejected: Number(b.rejected) || 0, reason: b.reason.trim(), results: b.results,
    })),
  }))

  return (
    <ActionForm action={action} className="card" submit={{ label: 'Save check', icon: 'ph-seal-check', cls: 'btn btn-success' }}>
      <input type="hidden" name="id" value={grnId} />
      <input type="hidden" name="batches" value={JSON.stringify(payload)} />
      <div className="tbl-top">
        <div>
          <h2 className="tbl-ttl"><i className="ph ph-seal-check" />Check the goods</h2>
          <ol className="qc-steps muted text-sm">
            <li><b>Batch details</b>: batch no and quantity (Assign batch to split a line)</li>
            <li><b>Inspection checks</b>: fill the format; red = out of spec</li>
            <li><b>Result</b>: rejected qty goes back on the PO, the rest into {storeName}</li>
          </ol>
        </div>
      </div>

      {items.map((i) => {
        const form = forms[i.m?.qc_form]
        const cs = checks.filter((c) => c.form === i.m?.qc_form)
        const total = sum(i.id)
        const off = Math.abs(total - Number(i.qty)) > 0.0005
        const left = Math.max(0, Number(i.qty) - total)
        const earlier = prev[i.material_id] || []
        const listId = `qc-batches-${i.id}`
        return (
          <section key={i.id} className="qc-line">
            <div className="qc-line-top">
              <div>
                <span className="mat-name">{i.m?.name}</span>
                <span className="mat-sub">
                  {i.m?.code} · {form ? `${form.doc_no || form.code} ${form.title}` : 'No inspection format set on this material (Settings → Materials → QC form)'}
                </span>
              </div>
              <div className="d-flex ai-c gap-10">
                <span className={`badge ${off ? 'b-bad' : 'b-ok'}`} role="status">
                  Assigned {fmt(total)} / {fmt(i.qty)} {i.m?.uom}{off ? ' — must match' : ' ✓'}
                </span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows((r) => ({ ...r, [i.id]: [...r[i.id], row(left ? String(+left.toFixed(4)) : '')] }))}>
                  <i className="ph ph-barcode" />Assign batch
                </button>
              </div>
            </div>
            <datalist id={listId}>{earlier.map((p) => <option key={p.batch_no} value={p.batch_no}>{[p.supplier_batch, day(p.date)].filter(Boolean).join(' · ')}</option>)}</datalist>
            {/* Laid out like the paper format: one row per testing property, one column per assigned batch. */}
            <div className="tbl-wrap">
              <table className="tbl tbl-sm qc-tbl">
                <thead>
                  <tr>
                    <th>Testing property</th>
                    <th>Method</th>
                    <th>Spec</th>
                    {rows[i.id].map((b, n) => (
                      <th key={b.key} className="qc-col">
                        <span className="d-flex ai-c gap-6">
                          Batch {n + 1}
                          {rows[i.id].length > 1 && (
                            <button type="button" className="btn-link danger" aria-label={`Remove batch ${n + 1}`}
                              onClick={() => setRows((r) => ({ ...r, [i.id]: r[i.id].filter((x) => x.key !== b.key) }))}><i className="ph ph-trash" /></button>
                          )}
                        </span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr className="qc-grp"><td colSpan={3 + rows[i.id].length}><i className="ph ph-barcode" />Batch details</td></tr>
                  <tr>
                    <td className="fw6">Batch number</td><td className="muted">Type</td><td className="muted text-xs">Pick an earlier batch or type one; blank = auto no</td>
                    {rows[i.id].map((b, n) => (
                      <td key={b.key}>
                        <input value={b.batch_no} list={listId} placeholder="Batch no" aria-label={`Batch number, batch ${n + 1}`} className="caps-input"
                          onChange={(e) => {
                            const v = e.target.value
                            const p = earlier.find((x) => x.batch_no === v.trim().toUpperCase())
                            upd(i.id, b.key, (x) => ({ ...x, batch_no: v, supplier_batch: p && !x.supplier_batch ? p.supplier_batch || '' : x.supplier_batch }))
                          }} />
                        {earlier.some((x) => x.batch_no === b.batch_no.trim().toUpperCase()) && <span className="qc-spec">Adds to an earlier batch</span>}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="fw6">Supplier batch / coil no</td><td className="muted">Label</td><td />
                    {rows[i.id].map((b, n) => (
                      <td key={b.key}><input value={b.supplier_batch} onChange={(e) => set(i.id, b.key, 'supplier_batch', e.target.value)} placeholder="Coil / lot no" aria-label={`Supplier batch, batch ${n + 1}`} /></td>
                    ))}
                  </tr>
                  <tr>
                    <td className="fw6">Received qty ({i.m?.uom})</td><td className="muted">Weigh / count</td><td />
                    {rows[i.id].map((b, n) => (
                      <td key={b.key}><input type="number" inputMode="decimal" step="any" min={0.001} required value={b.qty} onChange={(e) => set(i.id, b.key, 'qty', e.target.value)} aria-label={`Quantity, batch ${n + 1}`} /></td>
                    ))}
                  </tr>
                  {cs.length > 0 && <tr className="qc-grp"><td colSpan={3 + rows[i.id].length}><i className="ph ph-list-checks" />Inspection checks <span className="badge b-none">{cs.length}</span></td></tr>}
                  {cs.map((c) => (
                    <tr key={c.code}>
                      <td>{c.name}{c.unit ? <span className="muted"> ({c.unit})</span> : ''}</td>
                      <td className="muted text-sm">{c.method || '—'}</td>
                      <td className="text-xs qc-spec-cell">{specText(c, i.m) || <span className="muted">—</span>}</td>
                      {rows[i.id].map((b, n) => {
                        const v = b.results[c.code] ?? ''
                        const red = isBad(c, i.m, v)
                        return (
                          <td key={b.key}>
                            {c.check_type === 'PASS_FAIL' ? (
                              <div className="qc-pf" role="group" aria-label={`${c.name}, batch ${n + 1}`}>
                                <button type="button" className={`btn btn-sm${v === 'PASS' ? ' btn-success' : ' btn-ghost'}`} aria-pressed={v === 'PASS'}
                                  onClick={() => setRes(i.id, b.key, c.code, v === 'PASS' ? '' : 'PASS')}><i className="ph ph-check" />OK</button>
                                <button type="button" className={`btn btn-sm${v === 'FAIL' ? ' btn-danger' : ' btn-ghost'}`} aria-pressed={v === 'FAIL'}
                                  onClick={() => setRes(i.id, b.key, c.code, v === 'FAIL' ? '' : 'FAIL')}><i className="ph ph-x" />Not OK</button>
                              </div>
                            ) : c.check_type === 'CHOICE' ? (
                              <div className={red ? 'qc-bad-pick' : undefined}>
                                <Combobox value={v} onChange={(x) => setRes(i.id, b.key, c.code, x || '')} placeholder="Pick…"
                                  options={optionsOf(c).map((o) => ({ value: o, label: o }))} />
                              </div>
                            ) : (
                              <input type={c.check_type === 'NUMBER' ? 'number' : 'text'} inputMode={c.check_type === 'NUMBER' ? 'decimal' : undefined} step="any"
                                value={v} onChange={(e) => setRes(i.id, b.key, c.code, e.target.value)} aria-label={`${c.name}, batch ${n + 1}`} aria-invalid={red || undefined}
                                className={red ? 'qc-bad' : undefined} />
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                  <tr className="qc-grp"><td colSpan={3 + rows[i.id].length}><i className="ph ph-flag-checkered" />Result</td></tr>
                  <tr>
                    <td className="fw6">Rejected qty ({i.m?.uom})</td><td /><td className="muted text-xs">Rest goes into stock</td>
                    {rows[i.id].map((b, n) => (
                      <td key={b.key}><input type="number" inputMode="decimal" step="any" min={0} max={b.qty || undefined} value={b.rejected} placeholder="0"
                        onChange={(e) => set(i.id, b.key, 'rejected', e.target.value)} aria-label={`Rejected, batch ${n + 1}`} /></td>
                    ))}
                  </tr>
                  <tr>
                    <td className="fw6">Remarks / reason</td><td /><td className="muted text-xs">Needed when rejected</td>
                    {rows[i.id].map((b, n) => {
                      const bad = cs.filter((c) => isBad(c, i.m, b.results[c.code]))
                      return (
                        <td key={b.key}><input value={b.reason} onChange={(e) => set(i.id, b.key, 'reason', e.target.value)} required={Number(b.rejected) > 0}
                          placeholder={bad.length ? `Out of spec: ${bad.map((c) => c.name).join(', ')}` : 'Remarks'} aria-label={`Reason, batch ${n + 1}`} /></td>
                      )
                    })}
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        )
      })}
    </ActionForm>
  )
}
