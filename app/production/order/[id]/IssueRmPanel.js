'use client'
import { useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useFormStatus } from 'react-dom'
import Link from 'next/link'
import { qty as fmt } from '@/lib/tas'
import { Combobox, useRouteFoot } from '../../../ui'

const r3 = (n) => Math.round(n * 1000) / 1000
const batchLabel = (no) => (no === 'OPENING' ? 'Opening' : no)

// Oldest batches first (avail is already in FIFO order): how much of need each one gives.
function fifo(avail, need) {
  const out = {}
  let left = Number(need) || 0
  for (const b of avail) {
    if (left <= 0) break
    const take = Math.min(Number(b.qty), left)
    out[b.batch_no] = r3(take)
    left = r3(left - take)
  }
  return out
}

const toRow = (l) => ({
  key: l.key,
  material_id: l.material_id ? String(l.material_id) : '',
  bom_material_id: l.material_id ? String(l.material_id) : '',
  layer_name: l.layer_name || l.material_name || '',
  bom_name: l.material_name || '',
  uom: l.uom || 'KG',
  need: String(l.system_qty ?? ''),
  isBom: true,
  batchMode: 'fifo', // 'fifo' | 'single' | 'split'
  batchNo: '',
  splits: {},
})

function IssueSubmitButton({ formId, blocked, movingCount, partial, shortsCount, hasBlocker }) {
  const { pending } = useFormStatus()
  const label = pending
    ? 'Issuing…'
    : blocked
      ? 'Short: tick the box above, or Raise PO'
      : movingCount
        ? `Issue ${movingCount} material${movingCount > 1 ? 's' : ''}${partial && shortsCount ? ' and start' : ''}`
        : 'Nothing to issue: start production'
  return (
    <button type="submit" form={formId} className="btn btn-primary" disabled={pending || blocked || hasBlocker}>
      {pending ? <span className="spin" /> : <i className="ph ph-arrows-left-right" />}
      {label}
    </button>
  )
}

// Issue RM for one production order. Per row: pick/swap RM item, select or split RM batch (default FIFO),
// edit qty needed on line, or remove/add rows. Only this order's shortfall moves (auto_issue_plan).
// When inside a RouteDialog, the primary submit button moves to the dialog footer.
export default function IssueRmPanel({ lines = [], materials = [], stockMap = {}, rmBatches = [], action, back, children }) {
  const [items, setItems] = useState(() => lines.map(toRow))
  const [removedBom, setRemovedBom] = useState([])
  const [partial, setPartial] = useState(false)
  const next = useRef(1)
  const formId = useId()
  const formRef = useRef(null)
  const foot = useRouteFoot(formRef, true)

  const matById = useMemo(() => new Map(materials.map((m) => [String(m.id), m])), [materials])
  const rmOptions = useMemo(
    () => materials.map((m) => ({ value: String(m.id), label: m.name, badge: m.code, sub: m.uom })),
    [materials]
  )
  const batchesByMat = useMemo(() => {
    const m = new Map()
    for (const b of rmBatches) {
      const k = String(b.material_id)
      if (!m.has(k)) m.set(k, [])
      m.get(k).push(b)
    }
    return m
  }, [rmBatches])

  const matCounts = useMemo(() => {
    const counts = new Map()
    for (const r of items) if (r.material_id) counts.set(r.material_id, (counts.get(r.material_id) || 0) + 1)
    return counts
  }, [items])

  const rows = items.map((r) => {
    const mat = r.material_id ? matById.get(r.material_id) : null
    const st = r.material_id ? (stockMap[r.material_id] || { own: 0, free: 0, rm: 0 }) : { own: 0, free: 0, rm: 0 }
    const uom = mat?.uom || r.uom || 'KG'
    const n = Number(r.need) || 0
    const want = r3(Math.max(0, n - st.own - st.free))
    const short = r3(Math.max(0, want - st.rm))
    const issue = r3(want - short) // only what the RM store holds can move
    // auto_issue_plan issues (needed − this order's own − free on the line): send needed so that exactly `issue` moves.
    const send = r3(st.own + st.free + issue)
    const isDup = Boolean(r.material_id && (matCounts.get(r.material_id) || 0) > 1)
    const isSwapped = Boolean(r.isBom && r.material_id !== r.bom_material_id)

    const avail = r.material_id && !isDup && issue > 0 ? (batchesByMat.get(r.material_id) || []) : []
    const availByNo = Object.fromEntries(avail.map((b) => [b.batch_no, Number(b.qty) || 0]))
    const fifoSplit = fifo(avail, issue)

    let chosenBatches = []
    let picked = 0
    let overBatch = false
    let batchOff = false

    if (avail.length > 0 && r.batchMode === 'single' && r.batchNo) {
      chosenBatches = [{ batch_no: r.batchNo, qty: issue }]
      picked = issue
      overBatch = issue > (availByNo[r.batchNo] ?? 0) + 0.001
    } else if (avail.length > 0 && r.batchMode === 'split') {
      chosenBatches = Object.entries(r.splits)
        .map(([batch_no, q]) => ({ batch_no, qty: Number(q) || 0 }))
        .filter((b) => b.qty > 0)
      picked = r3(chosenBatches.reduce((t, b) => t + b.qty, 0))
      overBatch = chosenBatches.some((b) => b.qty > (availByNo[b.batch_no] ?? 0) + 0.001)
      batchOff = Math.abs(picked - issue) > 0.001
    }

    return {
      ...r,
      ...st,
      uom,
      material_name: mat?.name || r.bom_name || r.layer_name,
      material_code: mat?.code || '',
      want,
      short,
      issue,
      send,
      isDup,
      isSwapped,
      avail,
      availByNo,
      fifoSplit,
      chosenBatches,
      picked,
      overBatch,
      batchOff,
    }
  })

  const unmatched = rows.filter((r) => !r.material_id)
  const dupes = rows.filter((r) => r.isDup)
  const zeroAdded = rows.filter((r) => !r.isBom && !(Number(r.need) > 0))
  const emptyQty = rows.length > 0 && rows.every((r) => !(Number(r.need) > 0))
  const badBatches = rows.filter((r) => r.batchOff || r.overBatch)
  const shorts = rows.filter((r) => r.material_id && r.short > 0)
  const moving = rows.filter((r) => r.material_id && !r.isDup && r.issue > 0)
  const pending = shorts.map((r) => `${r.material_code ? `${r.material_code} ` : ''}${r.material_name} ${fmt(r.short)} ${r.uom}`).join(', ')
  const blocked = shorts.length > 0 && !partial
  const poHref = `/inventory/po?new=1&lines=${shorts.map((r) => `${r.material_id}:${r.short}`).join(',')}`

  const modified = removedBom.length > 0 || items.some((r) => !r.isBom || r.material_id !== r.bom_material_id || r.batchMode !== 'fifo')
  const showIssued = rows.some((r) => r.own > 0)

  const blocker =
    rows.length === 0 ? 'Add at least one material, or use Start anyway'
      : unmatched.length > 0 ? `Pick material or remove ${unmatched.length} unmatched row${unmatched.length > 1 ? 's' : ''}`
      : dupes.length > 0 ? 'Duplicate material selected'
      : zeroAdded.length > 0 ? 'Enter qty > 0 on added row(s)'
      : emptyQty ? 'Enter needed qty > 0, or use Start anyway'
      : badBatches.some((r) => r.overBatch) ? 'Batch qty exceeds RM stock'
      : badBatches.length > 0 ? 'Match chosen batch quantities to Will issue'
      : null

  const updateRow = (key, patch) => {
    setItems((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)))
  }

  const handleBatchPick = (r, val) => {
    if (!val) {
      updateRow(r.key, { batchMode: 'fifo', batchNo: '', splits: {} })
    } else if (val === '__split__') {
      updateRow(r.key, { batchMode: 'split', batchNo: '', splits: r.fifoSplit })
    } else {
      updateRow(r.key, { batchMode: 'single', batchNo: val, splits: {} })
    }
  }

  const removeRow = (row) => {
    setItems((prev) => prev.filter((r) => r.key !== row.key))
    if (row.isBom) setRemovedBom((prev) => [...prev, { ...row, batchMode: 'fifo', batchNo: '', splits: {} }])
  }

  const addRow = () => {
    setItems((prev) => [
      ...prev,
      { key: `extra-${next.current++}`, material_id: '', bom_material_id: '', layer_name: '', bom_name: '', uom: 'KG', need: '', isBom: false, batchMode: 'fifo', batchNo: '', splits: {} },
    ])
  }

  const restoreRemoved = () => {
    setItems((prev) => [...prev, ...removedBom])
    setRemovedBom([])
  }

  const resetToBom = () => {
    setItems(lines.map(toRow))
    setRemovedBom([])
  }

  const footHint = blocker ? (
    <span className="dpr-foot-msg is-warn">
      <i className="ph ph-warning-circle" />
      {blocker}
    </span>
  ) : (
    <span className="dpr-foot-msg">
      <span>
        <b>{rows.length}</b> material{rows.length === 1 ? '' : 's'}
        {moving.length > 0 ? ` · ${moving.length} to issue from RM` : ' · all on line'}
      </span>
    </span>
  )

  const submitBtn = (
    <IssueSubmitButton
      formId={formId}
      blocked={blocked}
      movingCount={moving.length}
      partial={partial}
      shortsCount={shorts.length}
      hasBlocker={Boolean(blocker)}
    />
  )

  return (
    <form id={formId} ref={formRef} action={action}>
      <input type="hidden" name="rm_custom" value="1" />
      {back && <input type="hidden" name="back" value={back} />}
      <input type="hidden" name="from_order" value="1" />
      {partial && shorts.length > 0 && <><input type="hidden" name="partial" value="1" /><input type="hidden" name="pending" value={pending} /></>}
      {moving.map((r) => (
        <span key={r.key}>
          <input type="hidden" name="rm_material" value={r.material_id} />
          <input type="hidden" name="rm_qty" value={r.send} />
          <input
            type="hidden"
            name="rm_batches"
            value={r.chosenBatches.length ? JSON.stringify(r.chosenBatches) : ''}
          />
        </span>
      ))}

      {unmatched.length > 0 && (
        <div className="banner warn mb-12">
          <i className="ph ph-warning" />
          <span>
            Pick a replacement material or remove: {unmatched.map((r) => r.layer_name || 'Added row').join(', ')}.
          </span>
        </div>
      )}

      {dupes.length > 0 && (
        <div className="banner error mb-12">
          <i className="ph ph-warning-circle" />
          <span>The same raw material is selected on multiple rows. Combine the quantity on one row or remove the duplicate.</span>
        </div>
      )}

      <div className="tbl-wrap">
        <table className="tbl issue-rm-tbl">
          <thead>
            <tr>
              <th>Material</th>
              <th style={{ width: 210 }}>Batch</th>
              <th className="r" style={{ width: 134 }}>Needed on line</th>
              {showIssued && <th className="r" style={{ width: 110 }}>Issued to order</th>}
              <th className="r" style={{ width: 90 }}>Free on line</th>
              <th className="r" style={{ width: 98 }}>In RM store</th>
              <th className="r" style={{ width: 100 }}>Will issue</th>
              <th style={{ width: 52 }}><span className="sr-only">Remove</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={showIssued ? 8 : 7} className="muted" style={{ textAlign: 'center', padding: '24px 16px' }}>
                  No raw materials selected. Add a material below, restore removed BOM items, or use <b>Start anyway</b>.
                </td>
              </tr>
            ) : rows.map((r) => {
              const badMat = !r.material_id || r.isDup
              const badQty = !r.isBom && !(Number(r.need) > 0)
              const fifoSummary = Object.entries(r.fifoSplit)
                .map(([no, q]) => `${batchLabel(no)} ${fmt(q)}`)
                .join(', ')
              const singleValid = r.batchMode === 'single' && r.avail.some((b) => b.batch_no === r.batchNo)
              const selectVal = r.batchMode === 'split' ? '__split__' : singleValid ? r.batchNo : ''

              return (
                <tr key={r.key}>
                  <td data-label="Material">
                    <div className="dpr-mat-cell">
                      <Combobox
                        value={r.material_id}
                        options={rmOptions}
                        placeholder="Choose raw material…"
                        className={badMat ? 'dpr-combo-bad' : ''}
                        wide
                        onChange={(v) => updateRow(r.key, { material_id: v, batchMode: 'fifo', batchNo: '', splits: {} })}
                      />
                      {(() => {
                        const hint = r.isBom
                          ? (r.isSwapped
                              ? `Replaced BOM: ${r.bom_name || r.layer_name}`
                              : !r.material_id
                                ? `BOM: ${r.layer_name} (no match — assign or remove)`
                                : r.layer_name !== r.material_name
                                  ? `BOM: ${r.layer_name}`
                                  : null)
                          : 'Added material'
                        return hint && <span className={`text-xs ${r.isSwapped ? 'dpr-warn-txt' : 'muted'}`}>{hint}</span>
                      })()}
                    </div>
                  </td>

                  <td data-label="Batch">
                    {r.avail.length === 0 ? (
                      <span className="muted">—</span>
                    ) : r.batchMode === 'split' ? (
                      <div className="issue-split-col">
                        {r.avail.map((b) => {
                          const over = (Number(r.splits[b.batch_no]) || 0) > Number(b.qty) + 0.001
                          return (
                            <label key={b.batch_no} className={`batch-chip edit issue-split-chip${over ? ' dpr-input-bad' : ''}`}>
                              <span className="issue-split-name" title={`${batchLabel(b.batch_no)} (${fmt(b.qty)} left)`}>
                                {batchLabel(b.batch_no)} <span className="muted">({fmt(b.qty)})</span>
                              </span>
                              <input
                                type="number"
                                inputMode="decimal"
                                step="any"
                                min={0}
                                max={Number(b.qty)}
                                value={r.splits[b.batch_no] ?? ''}
                                placeholder="0"
                                aria-label={`Issue from batch ${b.batch_no} for ${r.material_name}`}
                                onChange={(e) => updateRow(r.key, { splits: { ...r.splits, [b.batch_no]: e.target.value } })}
                              />
                            </label>
                          )
                        })}
                        <div className="issue-split-foot">
                          <span className={`text-xs${r.batchOff || r.overBatch ? ' red fw6' : ' muted'}`}>
                            {fmt(r.picked)} / {fmt(r.issue)} {r.uom}
                          </span>
                          <button
                            type="button"
                            className="btn-link text-xs"
                            onClick={() => updateRow(r.key, { batchMode: 'fifo', batchNo: '', splits: {} })}
                          >
                            FIFO
                          </button>
                        </div>
                      </div>
                    ) : (
                      <select
                        className={`issue-batch-sel${r.overBatch ? ' dpr-input-bad' : ''}`}
                        value={selectVal}
                        aria-label={`Batch for ${r.material_name}`}
                        onChange={(e) => handleBatchPick(r, e.target.value)}
                      >
                        <option value="">FIFO ({fifoSummary})</option>
                        {r.avail.map((b) => (
                          <option key={b.batch_no} value={b.batch_no}>
                            {batchLabel(b.batch_no)} ({fmt(b.qty)} left)
                          </option>
                        ))}
                        {r.avail.length > 1 && (
                          <option value="__split__">Split across batches…</option>
                        )}
                      </select>
                    )}
                  </td>

                  <td data-label="Needed on line">
                    <div className="dpr-uom-in">
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step="any"
                        value={r.need}
                        onChange={(e) => updateRow(r.key, { need: e.target.value })}
                        aria-label={`Needed on line, ${r.material_name || 'material'}`}
                        className={`dpr-qty-in${badQty ? ' dpr-input-bad' : ''}`}
                      />
                      <span className="muted text-xs">{r.uom}</span>
                    </div>
                  </td>
                  {showIssued && <td className="num" data-label="Issued to order">{r.own ? fmt(r.own) : <span className="muted">0</span>}</td>}
                  <td className="num" data-label="Free on line" title="On the line and held by no open production order">{r.free ? fmt(r.free) : <span className="muted">0</span>}</td>
                  <td className={`num${r.short > 0 ? ' red fw6' : ''}`} data-label="In RM store">
                    {r.material_id ? fmt(r.rm) : '—'}{r.short > 0 && <span className="mat-sub red">{fmt(r.short)} short</span>}
                  </td>
                  <td className="num fw6" data-label="Will issue">{r.issue ? `${fmt(r.issue)} ${r.uom}` : <span className="muted">nothing</span>}</td>
                  <td data-label="" className="nowrap">
                    <button
                      type="button"
                      className="btn-link danger"
                      title={r.isBom ? 'Remove from BOM for this issue' : 'Remove added row'}
                      aria-label={`Remove ${r.material_name || 'row'}`}
                      onClick={() => removeRow(r)}
                    >
                      <i className="ph ph-trash" />
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <div className="tbl-actions-bar">
        <div className="tbl-actions-left">
          <button type="button" className="btn btn-ghost btn-sm" onClick={addRow}>
            <i className="ph ph-plus" /> Add material
          </button>
          {removedBom.length > 0 && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={restoreRemoved}>
              <i className="ph ph-arrow-counter-clockwise" /> Restore removed ({removedBom.length})
            </button>
          )}
          {modified && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={resetToBom}>
              Reset to BOM
            </button>
          )}
        </div>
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

      {foot ? createPortal(
        <>
          <div className="foot-acts-left dpr-foot-left">{footHint}</div>
          {submitBtn}
        </>,
        foot,
      ) : (
        <div className="d-flex ai-c gap-10 mt-14 f-wrap">
          {submitBtn}
          {blocker && footHint}
          {children}
        </div>
      )}
    </form>
  )
}
