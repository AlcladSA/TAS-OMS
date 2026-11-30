'use client'
import { useMemo, useRef, useState } from 'react'
import { Combobox } from '../../ui'
import { createProduction } from '../actions'
import ActionForm from '../../inventory/ActionForm'
import FgSpecModal from '../FgSpecModal'
import { calcDprBOM, DEFAULT_CORE_SETTINGS, SCRAP_TYPES } from '@/lib/bom'

// otherSize: a row of rejected pieces cut to another size than its product (no good pieces, own width × length).
const blankRow = { item: '', plan_item: '', planned: null, good: '', rejected: '', reason: '', otherSize: false, reject_width: '', reject_length: '' }

// Coil and core lines say which batch was on the machine (migrate-034):
// batchStock = [{ material_id, batch_no, qty, store_id, store, store_type }]. Blank = oldest first.
const BATCH_KINDS = new Set(['TOP_COIL', 'BOTTOM_COIL', 'CORE'])
const fmtQty = (n) => Number(n).toLocaleString(undefined, { maximumFractionDigits: 1 })

export default function DprForm({
  fg,
  materials = [],
  planRows,
  options = {},
  coreSettings = [],
  batchStock = [],
  plan = null,
  back = '',
  defaultDate = '',
  defaultShift = 'DAY',
  defaultLine = '',
  shiftOptions = [],
  lineOptions = [],
  planPosition = {},
  children,
}) {
  // Row keys are also field names, so they start at 1 on the server and in the browser alike.
  const [rows, setRows] = useState(() =>
    (planRows?.length ? planRows : [blankRow]).map((r, i) => ({
      ...blankRow,
      ...r,
      key: i + 1,
      good: r.good ?? '',
      rejected: r.rejected ?? '',
      reason: r.reason ?? '',
    }))
  )
  const [lineId, setLineId] = useState(defaultLine)
  const [itemsList, setItemsList] = useState(fg)
  const [userEdits, setUserEdits] = useState({}) // { [cKey]: { material_id, actual_qty, reason, edited } }
  const [removedKeys, setRemovedKeys] = useState(() => new Set())
  const [extraUsage, setExtraUsage] = useState([]) // manual extra materials
  const [specModalOpen, setSpecModalOpen] = useState(false)
  const [specTargetRow, setSpecTargetRow] = useState(null)
  const [scrapEdits, setScrapEdits] = useState({}) // { [scrap_type]: { material_id, actual_kg, note } }
  const [otherScrap, setOtherScrap] = useState([]) // extra scrap lines: { key, material_id, actual_kg, note }
  const next = useRef(100)

  const row = () => ({ ...blankRow, key: ++next.current })
  const itemById = useMemo(() => new Map(itemsList.map((f) => [String(f.id), f])), [itemsList])
  const matById = useMemo(() => new Map(materials.map((m) => [String(m.id), m])), [materials])
  const fgOptions = useMemo(
    () => itemsList.map((f) => ({
      value: String(f.id),
      label: f.code,
      sub: f.color_name && !f.code?.includes(f.color_name) ? f.color_name : undefined,
    })),
    [itemsList]
  )
  const rmOptions = useMemo(
    () => materials.map((m) => ({ value: String(m.id), label: m.name, badge: m.code, sub: m.uom })),
    [materials]
  )

  const updateRow = (key, field, val) => {
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, [field]: val } : r)))
  }

  const handleSpecSelect = (item) => {
    setItemsList((prev) => (prev.some((x) => String(x.id) === String(item.id)) ? prev : [item, ...prev]))
    if (specTargetRow) {
      updateRow(specTargetRow, 'item', String(item.id))
    } else {
      const newKey = ++next.current
      setRows((rs) => [...rs, { ...blankRow, key: newKey, item: String(item.id) }])
    }
  }

  // Totals & row-level validation for Pieces produced
  const pieceStats = useMemo(() => {
    let totalGood = 0
    let totalRejected = 0
    let totalGoodM2 = 0
    let missingRejectReason = 0
    let missingRejectSize = 0
    let oversizeRejectWidth = 0

    for (const r of rows) {
      const itemObj = itemById.get(String(r.item))
      const good = r.otherSize ? 0 : Math.max(0, Number(r.good) || 0)
      const rej = Math.max(0, Number(r.rejected) || 0)
      if (itemObj) {
        totalGood += good
        totalRejected += rej
        const m2 = Number(itemObj.m2_per_pc) || ((Number(itemObj.width) || 0) * (Number(itemObj.length) || 0)) / 1e6
        totalGoodM2 += good * m2
      }
      if (rej > 0 && !String(r.reason || '').trim()) missingRejectReason++
      if (r.otherSize && rej > 0) {
        const w = Number(r.reject_width) || 0
        const l = Number(r.reject_length) || 0
        if (!(w > 0 && l > 0) || l > 10000) missingRejectSize++
        else if (itemObj?.width && w > Number(itemObj.width)) oversizeRejectWidth++
      }
    }

    return {
      totalGood,
      totalRejected,
      totalPieces: totalGood + totalRejected,
      totalGoodM2: Math.round(totalGoodM2 * 10) / 10,
      missingRejectReason,
      missingRejectSize,
      oversizeRejectWidth,
    }
  }, [rows, itemById])

  // ── Calculate dynamic BOM requirements from produced pieces ──
  const bomRows = useMemo(() => {
    const activeItems = rows
      .map((r) => {
        const itemObj = itemById.get(String(r.item))
        const good = r.otherSize ? 0 : Number(r.good) || 0
        const rej = Number(r.rejected) || 0
        if (!itemObj || good + rej <= 0) return null
        return r.otherSize
          ? { fg_item: itemObj, good_qty: 0, rejected_qty: rej, reject_width: Number(r.reject_width) || 0, reject_length: Number(r.reject_length) || 0 }
          : { fg_item: itemObj, good_qty: good, rejected_qty: rej }
      })
      .filter(Boolean)

    if (!activeItems.length) return []
    return calcDprBOM(activeItems, coreSettings.length ? coreSettings : DEFAULT_CORE_SETTINGS, materials)
  }, [rows, itemById, coreSettings, materials])

  // Merge BOM calculations with user edits; BOM rows default to System (BOM) so normal runs save with zero extra typing.
  const consumptionTable = useMemo(() => {
    const base = bomRows
      .filter((bom) => !removedKeys.has(bom.key))
      .map((bom) => {
        const edit = userEdits[bom.key] || {}
        const material_id = edit.material_id !== undefined ? edit.material_id : (bom.material_id ? String(bom.material_id) : '')
        const isEditedQty = edit.actual_qty !== undefined
        const actual_qty = isEditedQty ? edit.actual_qty : (bom.system_qty > 0 ? String(bom.system_qty) : '')
        const blank = String(actual_qty).trim() === ''
        const reason = edit.reason !== undefined ? edit.reason : ''
        const sys = Number(bom.system_qty) || 0
        const act = blank ? 0 : Number(actual_qty) || 0
        const diffQty = Math.round((act - sys) * 10) / 10
        const diffPct = sys > 0 ? Math.round(((act - sys) / sys) * 1000) / 10 : 0
        const isOverThreshold = !blank && Math.abs(diffPct) > 5.0

        return {
          ...bom,
          material_id,
          actual_qty,
          blank,
          isEditedQty,
          reason,
          diffQty,
          diffPct,
          isOverThreshold,
          snapshot: {
            system_qty: sys,
            actual_qty: act,
            diff_pct: diffPct,
            scrap_pct: bom.scrap_pct,
          },
        }
      })

    const extras = extraUsage.map((u) => {
      const edit = userEdits[u.key] || {}
      const material_id = edit.material_id !== undefined ? edit.material_id : u.material_id
      const actual_qty = edit.actual_qty !== undefined ? edit.actual_qty : (u.actual_qty || '')
      const reason = edit.reason !== undefined ? edit.reason : (u.reason || '')
      const act = Number(actual_qty) || 0
      const mat = matById.get(String(material_id))

      return {
        key: u.key,
        layer_type: 'OTHER',
        layer_name: 'Extra Material',
        material_id,
        suggested_mat_id: null,
        material_name: mat?.name || 'Manual Addition',
        system_qty: 0,
        actual_qty,
        blank: String(actual_qty).trim() === '',
        isEditedQty: false,
        uom: mat?.uom || 'KG',
        diffQty: act,
        diffPct: 100,
        isOverThreshold: act > 0,
        isExtra: true,
      }
    })

    return [...base, ...extras]
  }, [bomRows, removedKeys, userEdits, extraUsage, matById])

  const patchEdit = (key, patch) => {
    setUserEdits((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }))
  }

  const resetToBom = () => setUserEdits((prev) => {
    const nextEdits = {}
    for (const [k, v] of Object.entries(prev)) {
      if (k.startsWith('extra-')) {
        nextEdits[k] = v
      } else {
        const rest = { ...v }
        delete rest.actual_qty
        delete rest.edited
        if (Object.keys(rest).length) nextEdits[k] = rest
      }
    }
    return nextEdits
  })

  const editedCount = consumptionTable.filter((c) => !c.isExtra && c.isEditedQty).length
  const missingActual = consumptionTable.filter((c) => c.blank && c.system_qty > 0).length
  const missingMaterial = consumptionTable.filter((c) => !c.material_id && (c.system_qty > 0 || (Number(c.actual_qty) || 0) > 0)).length
  const missingReasonCount = consumptionTable.filter((c) => c.isOverThreshold && !String(c.reason || '').trim()).length

  // ── Wastage / scrap: one line per scrap type the BOM expects, plus any added by hand ──
  const scrapMats = materials.filter((m) => m.category === 'SCRAP')
  const scrapOptions = scrapMats.map((m) => ({ value: String(m.id), label: m.name, badge: m.code }))
  const scrapMatId = (type) => String(scrapMats.find((m) => m.code === SCRAP_TYPES[type]?.material)?.id || '')
  const scrapTable = [
    ...(bomRows.scrap || []).map((s) => {
      const e = scrapEdits[s.scrap_type] || {}
      return {
        key: s.scrap_type, scrap_type: s.scrap_type, label: s.label, expected_kg: s.expected_kg,
        material_id: e.material_id ?? scrapMatId(s.scrap_type),
        // Weighed on the floor, so blank until entered. Rejected panels can't easily go on a scale: suggest their weight.
        actual_kg: e.actual_kg ?? (s.scrap_type === 'PANEL_REJECT' ? String(s.expected_kg) : ''),
        note: e.note ?? '',
      }
    }),
    ...otherScrap.map((o) => ({ ...o, scrap_type: 'OTHER', label: SCRAP_TYPES.OTHER.label, expected_kg: 0 })),
  ]
  const setScrap = (rowObj, field, val) => {
    if (rowObj.scrap_type === 'OTHER') setOtherScrap((prev) => prev.map((o) => (o.key === rowObj.key ? { ...o, [field]: val } : o)))
    else setScrapEdits((prev) => ({ ...prev, [rowObj.key]: { ...prev[rowObj.key], [field]: val } }))
  }
  const scrapTotal = scrapTable.reduce((n, s) => n + (Number(s.actual_kg) || 0), 0)
  const scrapExpected = scrapTable.reduce((n, s) => n + s.expected_kg, 0)
  const missingScrapMaterial = scrapTable.filter((s) => (Number(s.actual_kg) || 0) > 0 && !s.material_id).length

  // A row of rejected pieces of another size, under the product of row `src`.
  const addOtherSize = (src) => {
    const f = itemById.get(String(src.item))
    const key = ++next.current
    setRows((rs) => {
      const i = rs.findIndex((x) => x.key === src.key)
      const r = { ...blankRow, key, item: src.item, plan_item: src.plan_item, label: src.label || f?.code, otherSize: true, reject_width: f?.width ? String(f.width) : '' }
      return [...rs.slice(0, i + 1), r, ...rs.slice(i + 1)]
    })
  }

  const addExtraMaterial = () => {
    const key = `extra-${++next.current}`
    setExtraUsage((prev) => [...prev, { key, material_id: '', actual_qty: '', reason: '' }])
  }

  const addScrapLine = () => {
    setOtherScrap((prev) => [...prev, { key: `other-${++next.current}`, material_id: '', actual_kg: '', note: '' }])
  }

  // First actionable validation message (mirrors createProduction checks on the server)
  const blocker =
    pieceStats.totalPieces <= 0 ? 'Enter good or rejected pieces above'
      : !lineId && lineOptions.length ? 'Select a production line'
      : pieceStats.missingRejectReason > 0 ? `${pieceStats.missingRejectReason} reject reason${pieceStats.missingRejectReason > 1 ? 's' : ''} needed`
      : pieceStats.missingRejectSize > 0 ? 'Enter width × length (mm) for cut rejects'
      : pieceStats.oversizeRejectWidth > 0 ? 'Reject width exceeds product width'
      : bomRows.missingCores?.length > 0 ? `Missing core BOM (${bomRows.missingCores.join(', ')})`
      : missingMaterial > 0 ? `Pick material on ${missingMaterial} row${missingMaterial > 1 ? 's' : ''}`
      : missingActual > 0 ? `Enter actual used (${missingActual} left)`
      : missingReasonCount > 0 ? `Reason needed on ${missingReasonCount} material row${missingReasonCount > 1 ? 's' : ''}`
      : missingScrapMaterial > 0 ? `Pick scrap material (${missingScrapMaterial})`
      : null

  const footLeft = blocker ? (
    <span className={`dpr-foot-msg${pieceStats.totalPieces > 0 ? ' is-warn' : ''}`}>
      {pieceStats.totalPieces > 0 && <i className="ph ph-warning-circle" />}
      {blocker}
    </span>
  ) : (
    <span className="dpr-foot-msg is-ok">
      <i className="ph ph-check-circle" />
      <span>
        <b>{pieceStats.totalGood.toLocaleString()}</b> good{pieceStats.totalGoodM2 > 0 ? ` (${fmtQty(pieceStats.totalGoodM2)} m²)` : ''}
        {pieceStats.totalRejected > 0 && <> · <b className="red">{pieceStats.totalRejected.toLocaleString()}</b> rej</>}
        {consumptionTable.length > 0 && <> · {consumptionTable.length} RM</>}
        {scrapTotal > 0 && <> · {fmtQty(scrapTotal)} kg scrap</>}
      </span>
    </span>
  )

  return (
    <>
      <ActionForm
        action={createProduction}
        footLeft={footLeft}
        submit={{ label: 'Save production', icon: 'ph-check', disabled: Boolean(blocker) }}
      >
        <section className="fsec compact dpr-head-sec">
          {children || (
            <>
              <h2 className="fsec-ttl dpr-entry-ttl"><i className="ph ph-factory" />Production entry{plan ? ` for ${plan.plan_no}` : ''}</h2>
              {plan && <input type="hidden" name="plan" value={plan.id} />}
              {back && <input type="hidden" name="back" value={back} />}
              <div className="dpr-head-grid">
                <div className="fg">
                  <label htmlFor="date">Date</label>
                  <input id="date" name="date" type="date" defaultValue={defaultDate} max={defaultDate} required />
                </div>
                <div className="fg">
                  <label htmlFor="shift">Shift</label>
                  <Combobox id="shift" name="shift" defaultValue={defaultShift} required options={shiftOptions} />
                </div>
                <div className="fg">
                  <label htmlFor="line">Production line <span className="req">*</span></label>
                  <Combobox
                    id="line"
                    name="line"
                    value={lineId}
                    onChange={setLineId}
                    placeholder="Select line…"
                    required
                    requiredMsg="Choose a production line."
                    options={lineOptions}
                  />
                </div>
                <div className="fg">
                  <label htmlFor="operator">Operator / incharge</label>
                  <input id="operator" name="operator" placeholder="Shift incharge…" />
                </div>
                <div className="fg dpr-notes-fg">
                  <label htmlFor="notes">Notes</label>
                  <input id="notes" name="notes" placeholder="Breakdowns, coil changes, line remarks…" />
                </div>
              </div>
            </>
          )}
        </section>

        {/* 1. Pieces produced */}
        <div className="card mb-12">
          <div className="tbl-top dpr-sec-head">
            <div className="dpr-sec-title-col">
              <h2 className="tbl-ttl">
                <i className="ph ph-stack" />
                Pieces produced
                <span className="badge b-none">{rows.length}</span>
              </h2>
              <span className="muted text-xs">
                Good pcs wait for FG QC · rejected pcs require a reason · <i className="ph ph-scissors" aria-hidden="true" /> adds rejects cut to another size
              </span>
            </div>
            {pieceStats.totalPieces > 0 && (
              <div className="dpr-sec-pills">
                <span className="badge b-ok">{pieceStats.totalGood.toLocaleString()} good</span>
                {pieceStats.totalRejected > 0 && <span className="badge b-bad">{pieceStats.totalRejected.toLocaleString()} rej</span>}
              </div>
            )}
          </div>

          <div className="tbl-wrap">
            <table className="tbl dpr-pieces-tbl">
              <thead>
                <tr>
                  <th>Item (product + size)</th>
                  <th className="r" style={{ width: 120 }}>Planned left</th>
                  <th className="r" style={{ width: 110 }}>Good pcs</th>
                  <th className="r" style={{ width: 116 }}>Rejected pcs</th>
                  <th style={{ width: '24%' }}>Reject reason</th>
                  <th style={{ width: 90 }}><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const itemObj = itemById.get(String(r.item))
                  const rejQty = Number(r.rejected) || 0
                  const hasRej = rejQty > 0
                  const needsReason = hasRej && !String(r.reason || '').trim()
                  const wNum = Number(r.reject_width) || 0
                  const lNum = Number(r.reject_length) || 0
                  const badW = r.otherSize && hasRej && (!(wNum > 0) || (itemObj?.width && wNum > Number(itemObj.width)))
                  const badL = r.otherSize && hasRej && (!(lNum > 0) || lNum > 10000)

                  return (
                    <tr key={r.key}>
                      <td data-label="Item">
                        <input type="hidden" name="row" value={r.key} />
                        <input type="hidden" name={`plan_item_${r.key}`} value={r.plan_item} />
                        {r.otherSize ? (
                          <>
                            <input type="hidden" name={`item_${r.key}`} value={r.item} />
                            <input type="hidden" name={`other_size_${r.key}`} value="1" />
                            <span className="mat-name">{r.label}</span>
                            <span className="mat-sub">Rejected, cut to another size (mm)</span>
                            <div className="d-flex ai-c gap-6 mt-4">
                              <input
                                name={`reject_width_${r.key}`}
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={itemObj?.width || undefined}
                                step={1}
                                placeholder="Width"
                                aria-label="Width of the rejected pieces (mm)"
                                value={r.reject_width}
                                onChange={(e) => updateRow(r.key, 'reject_width', e.target.value)}
                                style={{ width: 92, textAlign: 'right', ...(badW ? { borderColor: 'var(--red)' } : undefined) }}
                                required
                              />
                              <span className="muted">×</span>
                              <input
                                name={`reject_length_${r.key}`}
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={10000}
                                step={1}
                                placeholder="Length"
                                aria-label="Length of the rejected pieces (mm)"
                                value={r.reject_length}
                                onChange={(e) => updateRow(r.key, 'reject_length', e.target.value)}
                                style={{ width: 92, textAlign: 'right', ...(badL ? { borderColor: 'var(--red)' } : undefined) }}
                                required
                              />
                              <span className="muted text-xs">mm</span>
                            </div>
                          </>
                        ) : r.plan_item ? (
                          <>
                            <input type="hidden" name={`item_${r.key}`} value={r.item} />
                            <span className="mat-name">{r.label}</span>
                          </>
                        ) : (
                          <div className="d-flex gap-6 ai-c">
                            <Combobox
                              name={`item_${r.key}`}
                              value={r.item}
                              onChange={(v) => updateRow(r.key, 'item', v)}
                              options={fgOptions}
                              placeholder="Search item…"
                              wide
                            />
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              title="Configure panel specification"
                              aria-label="Configure panel specification"
                              style={{ padding: '0 8px', flexShrink: 0, height: 34 }}
                              onClick={() => {
                                setSpecTargetRow(r.key)
                                setSpecModalOpen(true)
                              }}
                            >
                              <i className="ph ph-sliders-horizontal" />
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="num" data-label="Planned left">{r.otherSize ? '—' : r.planned ?? '—'}</td>
                      <td data-label="Good pcs">
                        {r.otherSize ? <div className="num muted">0</div> : (
                          <input
                            name={`good_${r.key}`}
                            type="number"
                            inputMode="numeric"
                            min={0}
                            step={1}
                            placeholder="0"
                            aria-label="Good pieces"
                            value={r.good}
                            onChange={(e) => updateRow(r.key, 'good', e.target.value)}
                            className="dpr-qty-in"
                          />
                        )}
                      </td>
                      <td data-label="Rejected pcs">
                        <input
                          name={`rejected_${r.key}`}
                          type="number"
                          inputMode="numeric"
                          min={0}
                          step={1}
                          placeholder="0"
                          aria-label="Rejected pieces"
                          value={r.rejected}
                          onChange={(e) => updateRow(r.key, 'rejected', e.target.value)}
                          className={`dpr-qty-in${hasRej ? ' is-rej' : ''}`}
                        />
                      </td>
                      <td data-label="Reject reason">
                        <input
                          name={`reason_${r.key}`}
                          disabled={!hasRej && !String(r.reason || '').trim()}
                          required={hasRej}
                          placeholder={hasRej ? 'Required: dent, coating, delamination…' : 'Only if rejected > 0'}
                          aria-label="Reject reason"
                          value={r.reason}
                          onChange={(e) => updateRow(r.key, 'reason', e.target.value)}
                          className={needsReason ? 'dpr-input-bad' : undefined}
                        />
                      </td>
                      <td data-label="" className="nowrap">
                        <div className="row-acts">
                          {!r.otherSize && r.item && (
                            <button
                              type="button"
                              className="btn-link"
                              title="Add rejected pieces of this product cut to another size"
                              aria-label="Add rejected pieces of another size"
                              onClick={() => addOtherSize(r)}
                            >
                              <i className="ph ph-scissors" />
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-link danger"
                            disabled={rows.length === 1}
                            title={rows.length === 1 ? 'At least one row is needed' : 'Remove this row'}
                            aria-label="Remove row"
                            onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                          >
                            <i className="ph ph-trash" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="tbl-actions-bar">
            <div className="tbl-actions-left">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows((rs) => [...rs, row()])}>
                <i className="ph ph-plus" /> Add item
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setSpecTargetRow(null)
                  setSpecModalOpen(true)
                }}
              >
                <i className="ph ph-sliders-horizontal" /> Custom size / product
              </button>
            </div>
          </div>
        </div>

        {/* 2. Material used (Auto-filled from BOM + editable Actuals) */}
        <div className="card mb-12">
          <div className="tbl-top dpr-sec-head">
            <div className="dpr-sec-title-col">
              <h2 className="tbl-ttl">
                <i className="ph ph-package" />
                Raw Material Used (BOM &amp; Actual)
                <span className="badge b-none">{consumptionTable.length}</span>
              </h2>
              <span className="muted text-xs">
                Pre-filled from BOM · edit any material or quantity used · difference &gt; 5% requires a reason
              </span>
            </div>
            <div className="dpr-sec-pills">
              {editedCount > 0 && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={resetToBom}>
                  <i className="ph ph-arrow-counter-clockwise" /> Reset to BOM ({editedCount})
                </button>
              )}
              {missingReasonCount > 0 && (
                <span className="badge b-bad fw6">
                  <i className="ph ph-warning-circle" /> {missingReasonCount} reason needed
                </span>
              )}
            </div>
          </div>

          {bomRows.missingCores?.length > 0 && (
            <div className="banner error" role="alert" style={{ margin: '0 0 12px' }}>
              <i className="ph ph-warning-circle" />
              <span>No BOM settings for core type {bomRows.missingCores.join(', ')}: its material can&apos;t be worked out. Add it under Settings → BOM &amp; Recipes before saving.</span>
            </div>
          )}
          {[...removedKeys].map((rk) => (
            <input key={rk} type="hidden" name="removed_consumption_row" value={rk} />
          ))}

          {consumptionTable.length === 0 ? (
            <div className="dpr-empty-strip">
              <span className="muted text-sm">
                <i className="ph ph-calculator" />{' '}
                {removedKeys.size > 0
                  ? 'All BOM materials were removed for this entry.'
                  : 'Enter good or rejected pieces above to calculate raw material consumption.'}
              </span>
              <div className="tbl-actions-left">
                <button type="button" className="btn btn-ghost btn-sm" onClick={addExtraMaterial} title="Chemicals, tape, packaging or anything else used">
                  <i className="ph ph-plus" /> Add extra material
                </button>
                {removedKeys.size > 0 && (
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRemovedKeys(new Set())}>
                    <i className="ph ph-arrow-counter-clockwise" /> Restore removed BOM ({removedKeys.size})
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="tbl-wrap">
                <table className="tbl dpr-rm-tbl">
                  <thead>
                    <tr>
                      <th style={{ width: '34%' }}>Material</th>
                      <th style={{ width: 144 }}>Batch</th>
                      <th className="r" style={{ width: 110 }}>System (BOM)</th>
                      <th className="r" style={{ width: 138 }}>Actual used</th>
                      <th className="r" style={{ width: 78 }}>Diff</th>
                      <th>Reason (if different)</th>
                      <th style={{ width: 52 }}><span className="sr-only">Action</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {consumptionTable.map((c) => {
                      const k = c.key
                      const matObj = matById.get(String(c.material_id))
                      const pos = c.material_id ? planPosition[String(c.material_id)] : null
                      const needsMat = !c.material_id && (c.system_qty > 0 || (Number(c.actual_qty) || 0) > 0)
                      const needsReason = c.isOverThreshold && !String(c.reason || '').trim()
                      const showBatch = BATCH_KINDS.has(matObj?.kind)
                      const lineBatches = showBatch
                        ? batchStock.filter((b) => String(b.material_id) === String(c.material_id) && String(b.store_id) === String(lineId))
                        : []
                      const otherBatches = showBatch
                        ? batchStock.filter((b) => String(b.material_id) === String(c.material_id) && String(b.store_id) !== String(lineId))
                        : []
                      const orderedBatches = [...lineBatches, ...otherBatches]
                      const namedLineBatches = lineBatches.filter((b) => b.batch_no && b.batch_no !== 'OPENING')
                      const lineAvail = pos ? pos.line_stock : lineBatches.reduce((n, b) => n + (Number(b.qty) || 0), 0)
                      const actNum = Number(c.actual_qty) || 0
                      const isShortOnLine = Boolean(c.material_id && lineId && (pos || lineBatches.length > 0) && actNum > lineAvail + 0.05)
                      const norm = (s) => String(s || '').trim().toUpperCase()
                      const showBomHint = !c.isExtra && (!c.material_id || norm(matObj?.name) !== norm(c.layer_name))
                      const hasMeta = c.is_coil || pos || showBomHint

                      const diffText = c.isExtra ? 'Extra'
                        : c.blank ? '—'
                        : Math.abs(c.diffPct) <= 0.05 ? 'BOM'
                        : `${c.diffPct > 0 ? '+' : ''}${c.diffPct.toFixed(1)}%`

                      return (
                        <tr key={k} className={needsReason ? 'dpr-row-alert' : undefined}>
                          <td data-label="Material">
                            <input type="hidden" name="consumption_row" value={k} />
                            <input type="hidden" name={`c_layer_${k}`} value={c.layer_type} />
                            <input type="hidden" name={`c_suggested_${k}`} value={c.suggested_mat_id || ''} />
                            <input type="hidden" name={`c_system_${k}`} value={c.system_qty} />
                            <input type="hidden" name={`c_uom_${k}`} value={c.uom} />
                            <input type="hidden" name={`c_snapshot_${k}`} value={JSON.stringify(c.snapshot || {})} />

                            <div className="dpr-mat-cell">
                              <Combobox
                                name={`c_material_${k}`}
                                value={c.material_id}
                                options={rmOptions}
                                placeholder="Choose material…"
                                className={needsMat ? 'dpr-combo-bad' : ''}
                                wide
                                onChange={(v) => patchEdit(k, { material_id: v })}
                              />
                              {hasMeta && (
                                <div className="dpr-mat-meta">
                                  {c.is_coil && <span className="badge b-info dpr-mini-badge">Coil</span>}
                                  {showBomHint && <span className="text-xs muted">BOM: {c.layer_name}</span>}
                                  {pos && (
                                    <span className={`text-xs ${isShortOnLine ? 'dpr-warn-txt' : 'muted'}`}>
                                      On line: {fmtQty(pos.line_stock)} {c.uom}{isShortOnLine ? ' · auto-issues diff' : ''}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </td>

                          <td className="va-m" data-label="Batch">
                            {showBatch ? (
                              <>
                                <input
                                  key={`${k}-${c.material_id}-${lineId}`}
                                  id={`c_batch_${k}`}
                                  name={`c_batch_${k}`}
                                  list={`dpr-batches-${k}`}
                                  placeholder={namedLineBatches.length ? `Line: ${namedLineBatches[0].batch_no}` : 'Auto (FIFO)'}
                                  aria-label={`Batch for ${matObj?.name || c.layer_name}`}
                                  className="caps-input dpr-batch-in"
                                />
                                <datalist id={`dpr-batches-${k}`}>
                                  {orderedBatches.map((b) => (
                                    <option key={`${b.store_id}-${b.batch_no}`} value={b.batch_no}>
                                      {`${String(b.store_id) === String(lineId) ? 'On line' : b.store}: ${fmtQty(b.qty)} left`}
                                    </option>
                                  ))}
                                </datalist>
                              </>
                            ) : (
                              <span className="muted">—</span>
                            )}
                          </td>

                          <td className="num va-m" data-label="System (BOM)">
                            {c.isExtra ? <span className="muted">—</span> : (
                              <>
                                <span className="fw6">{fmtQty(c.system_qty)}</span>{' '}
                                <span className="muted text-xs">{c.uom}</span>
                              </>
                            )}
                          </td>

                          <td className="va-m" data-label="Actual used">
                            <div className="dpr-uom-in">
                              <input
                                name={`c_actual_${k}`}
                                type="number"
                                inputMode="decimal"
                                min={0}
                                step="any"
                                value={c.actual_qty}
                                placeholder={c.system_qty > 0 ? String(c.system_qty) : '0'}
                                required={c.system_qty > 0}
                                onChange={(e) => patchEdit(k, { actual_qty: e.target.value, edited: true })}
                                aria-label="Actual quantity used"
                                className={`dpr-qty-in${c.blank && c.system_qty > 0 ? ' dpr-input-bad' : ''}`}
                              />
                              <span className="muted text-xs">{c.uom}</span>
                            </div>
                          </td>

                          <td className="num va-m" data-label="Difference">
                            <span
                              className={`badge ${
                                c.isExtra ? 'b-info'
                                  : c.isOverThreshold ? 'b-bad'
                                  : !c.blank && Math.abs(c.diffPct) > 0.05 ? 'b-warn'
                                  : 'b-none'
                              }`}
                            >
                              {diffText}
                            </span>
                            {!c.blank && !c.isExtra && Math.abs(c.diffQty) > 0.05 && (
                              <div className="muted text-xs mt-2">
                                {c.diffQty > 0 ? `+${fmtQty(c.diffQty)}` : fmtQty(c.diffQty)} {c.uom}
                              </div>
                            )}
                          </td>

                          <td className="va-m" data-label="Reason">
                            <input
                              name={`c_reason_${k}`}
                              value={c.reason}
                              placeholder={
                                c.isExtra && actNum > 0 ? 'Required: why extra material…'
                                  : c.isOverThreshold ? 'Required: over 5% variance…'
                                  : 'Optional note…'
                              }
                              aria-label="Reason for variance"
                              onChange={(e) => patchEdit(k, { reason: e.target.value })}
                              required={c.isOverThreshold}
                              className={needsReason ? 'dpr-input-bad' : undefined}
                            />
                          </td>

                          <td className="va-m" data-label="">
                            <button
                              type="button"
                              className="btn-link danger"
                              title={c.isExtra ? 'Remove extra material' : 'Remove material for this production only'}
                              aria-label={c.isExtra ? 'Remove extra material' : `Remove ${c.layer_name}`}
                              onClick={() => {
                                if (c.isExtra) setExtraUsage((prev) => prev.filter((x) => x.key !== k))
                                else setRemovedKeys((prev) => new Set(prev).add(k))
                                setUserEdits((prev) => {
                                  const n = { ...prev }
                                  delete n[k]
                                  return n
                                })
                              }}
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
                  <button type="button" className="btn btn-ghost btn-sm" onClick={addExtraMaterial} title="Chemicals, tape, packaging or anything else used">
                    <i className="ph ph-plus" /> Add extra material
                  </button>
                  {removedKeys.size > 0 && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRemovedKeys(new Set())}>
                      <i className="ph ph-arrow-counter-clockwise" /> Restore removed BOM ({removedKeys.size})
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* 3. Wastage / scrap generated: output weighed off the line, into the Scrap store */}
        <div className="card">
          <div className="tbl-top dpr-sec-head">
            <div className="dpr-sec-title-col">
              <h2 className="tbl-ttl">
                <i className="ph ph-recycle" />
                Wastage / Scrap Generated
                {scrapTotal > 0 && <span className="badge b-none">{fmtQty(scrapTotal)} kg</span>}
              </h2>
              <span className="muted text-xs">
                Optional · weigh scrap off the line into the Scrap store (empty lines are not saved)
              </span>
            </div>
            {scrapTable.length === 0 && (
              <div className="dpr-sec-pills">
                <button type="button" className="btn btn-ghost btn-sm" onClick={addScrapLine}>
                  <i className="ph ph-plus" /> Add scrap line
                </button>
              </div>
            )}
          </div>

          {scrapTable.length > 0 && (
            <>
              <div className="tbl-wrap">
                <table className="tbl dpr-scrap-tbl">
                  <thead>
                    <tr>
                      <th style={{ width: '20%' }}>Scrap type</th>
                      <th style={{ width: '28%' }}>Scrap material</th>
                      <th className="r" style={{ width: 114 }}>Expected (BOM)</th>
                      <th className="r" style={{ width: 140 }}>Actual weighed</th>
                      <th>Note</th>
                      <th style={{ width: 52 }}><span className="sr-only">Remove</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {scrapTable.map((s) => {
                      const needsMat = (Number(s.actual_kg) || 0) > 0 && !s.material_id
                      return (
                        <tr key={s.key}>
                          <td data-label="Scrap type">
                            <input type="hidden" name="w_row" value={s.key} />
                            <input type="hidden" name={`w_type_${s.key}`} value={s.scrap_type} />
                            <span className="fw6">{s.label}</span>
                          </td>
                          <td data-label="Scrap material">
                            <Combobox
                              name={`w_material_${s.key}`}
                              value={s.material_id}
                              options={scrapOptions}
                              placeholder={scrapOptions.length ? 'Choose scrap material…' : 'Run migrate-022.sql first'}
                              className={needsMat ? 'dpr-combo-bad' : ''}
                              wide
                              onChange={(v) => setScrap(s, 'material_id', v)}
                            />
                          </td>
                          <td className="num va-m" data-label="Expected (BOM)">
                            {s.expected_kg > 0 ? <><span className="fw6">{fmtQty(s.expected_kg)}</span> <span className="muted text-xs">KG</span></> : <span className="muted">—</span>}
                          </td>
                          <td className="va-m" data-label="Actual weighed">
                            <div className="dpr-uom-in">
                              <input
                                name={`w_actual_${s.key}`}
                                type="number"
                                inputMode="decimal"
                                min={0}
                                step="any"
                                placeholder="Weigh"
                                aria-label={`Actual ${s.label} weighed (kg)`}
                                value={s.actual_kg}
                                onChange={(e) => setScrap(s, 'actual_kg', e.target.value)}
                                className="dpr-qty-in"
                              />
                              <span className="muted text-xs">KG</span>
                            </div>
                          </td>
                          <td className="va-m" data-label="Note">
                            <input
                              name={`w_note_${s.key}`}
                              value={s.note}
                              placeholder="Optional notes…"
                              aria-label={`Note for ${s.label}`}
                              onChange={(e) => setScrap(s, 'note', e.target.value)}
                            />
                          </td>
                          <td className="va-m" data-label="">
                            {s.scrap_type === 'OTHER' && (
                              <button
                                type="button"
                                className="btn-link danger"
                                title="Remove scrap line"
                                aria-label="Remove scrap line"
                                onClick={() => setOtherScrap((prev) => prev.filter((o) => o.key !== s.key))}
                              >
                                <i className="ph ph-trash" />
                              </button>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th colSpan={2} className="fw7">Total</th>
                      <th className="num fw7">{scrapExpected ? `${fmtQty(scrapExpected)} KG` : '—'}</th>
                      <th className="num fw7">{scrapTotal ? `${fmtQty(scrapTotal)} KG` : '—'}</th>
                      <th colSpan={2}></th>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <div className="tbl-actions-bar">
                <div className="tbl-actions-left">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={addScrapLine}>
                    <i className="ph ph-plus" /> Add scrap line
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </ActionForm>

      <FgSpecModal
        open={specModalOpen}
        onClose={() => setSpecModalOpen(false)}
        onSelect={handleSpecSelect}
        options={options}
      />
    </>
  )
}
