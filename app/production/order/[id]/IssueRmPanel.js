'use client'
import { useState } from 'react'
import Link from 'next/link'
import { qty as fmt } from '@/lib/tas'

const r3 = (n) => Math.round(n * 1000) / 1000

// Issue RM for one production order. Per BOM material: needed on the line (editable), still on the line from what was
// issued to THIS order, free on the line (held by no open order), in the RM store, and what will be issued. Only this
// order's shortfall moves (auto_issue_plan, migrate-024): material issued for another order never counts.
// lines: [{ key, material_id, material_name, material_code, layer_name, system_qty, uom, own, free, rm }]
// action: autoIssuePlan bound to the order. extra: shown under the table (Start anyway).
export default function IssueRmPanel({ lines, action, children }) {
  const [need, setNeed] = useState(() => Object.fromEntries(lines.map((l) => [l.key, String(l.system_qty)])))
  const [partial, setPartial] = useState(false)
  const rows = lines.map((l) => {
    const n = Number(need[l.key]) || 0
    const want = r3(Math.max(0, n - l.own - l.free))
    const short = r3(Math.max(0, want - l.rm))
    const issue = r3(want - short) // only what the RM store holds can move
    // auto_issue_plan issues (needed − this order's own − free on the line): send needed so that exactly `issue` moves.
    return { ...l, want, short, issue, send: r3(l.own + l.free + issue) }
  })
  const unmatched = rows.filter((r) => !r.material_id)
  const shorts = rows.filter((r) => r.material_id && r.short > 0)
  const moving = rows.filter((r) => r.material_id && r.issue > 0)
  const pending = shorts.map((r) => `${r.material_name} ${fmt(r.short)} ${r.uom}`).join(', ')
  const blocked = shorts.length > 0 && !partial
  const poHref = `/inventory/po?new=1&lines=${shorts.map((r) => `${r.material_id}:${r.short}`).join(',')}`

  return (
    <form action={action}>
      <input type="hidden" name="rm_custom" value="1" />
      <input type="hidden" name="from_order" value="1" />
      {partial && shorts.length > 0 && <><input type="hidden" name="partial" value="1" /><input type="hidden" name="pending" value={pending} /></>}
      {moving.map((r) => (
        <span key={r.key}><input type="hidden" name="rm_material" value={r.material_id} /><input type="hidden" name="rm_qty" value={r.send} /></span>
      ))}
      {unmatched.length > 0 && (
        <div className="banner warn mb-14"><i className="ph ph-warning" /><span>No material in Materials for: {unmatched.map((r) => r.layer_name).join(', ')}. Add it under Materials to issue it from here.</span></div>
      )}
      <div className="tbl-wrap">
        <table className="tbl">
          <thead>
            <tr>
              <th>Material</th><th style={{ width: 140 }}>Needed on line</th><th className="r">Issued to this order</th>
              <th className="r">Free on line</th><th className="r">In RM store</th><th className="r">Will issue</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td data-label="Material">
                  <span className="mat-name">{r.material_id ? r.material_name : r.layer_name}</span>
                  <span className="mat-sub">{r.material_id ? r.material_code : 'No matching material'}</span>
                </td>
                <td data-label="Needed on line">
                  <div className="d-flex ai-c gap-4">
                    <input type="number" inputMode="decimal" min={0} step="any" value={need[r.key]} disabled={!r.material_id}
                      onChange={(e) => setNeed((x) => ({ ...x, [r.key]: e.target.value }))}
                      aria-label={`Needed on line, ${r.material_name}`} style={{ width: 100, textAlign: 'right' }} />
                    <span className="muted text-xs">{r.uom}</span>
                  </div>
                </td>
                <td className="num" data-label="Issued to this order">{r.own ? fmt(r.own) : <span className="muted">0</span>}</td>
                <td className="num" data-label="Free on line" title="On the line and held by no open production order">{r.free ? fmt(r.free) : <span className="muted">0</span>}</td>
                <td className={`num${r.short > 0 ? ' red fw6' : ''}`} data-label="In RM store">
                  {r.material_id ? fmt(r.rm) : '—'}{r.short > 0 && <span className="mat-sub red">{fmt(r.short)} short</span>}
                </td>
                <td className="num fw6" data-label="Will issue">{r.issue ? `${fmt(r.issue)} ${r.uom}` : <span className="muted">nothing</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {shorts.length > 0 && (
        <div className="banner warn mt-10">
          <i className="ph ph-warning" />
          <div>
            <div>Short in the RM store: {pending}. <Link prefetch={false} href={poHref}>Raise PO</Link></div>
            <label className="d-flex ai-c gap-6 mt-4" style={{ fontWeight: 600 }}>
              <input type="checkbox" checked={partial} onChange={(e) => setPartial(e.target.checked)} style={{ width: 18, height: 18 }} />
              Issue what&apos;s in stock now and start; the rest stays pending on this order
            </label>
          </div>
        </div>
      )}

      <div className="d-flex ai-c gap-10 mt-14 f-wrap">
        <button type="submit" className="btn btn-primary" disabled={blocked}>
          <i className="ph ph-arrows-left-right" />
          {blocked ? 'Short: tick the box above, or Raise PO' : moving.length ? `Issue ${moving.length} material${moving.length > 1 ? 's' : ''}${partial && shorts.length ? ' and start' : ''}` : 'Nothing to issue: start production'}
        </button>
        {children}
      </div>
    </form>
  )
}
