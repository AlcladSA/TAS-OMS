'use client'
import { useState } from 'react'
import { Combobox } from '../../ui'
import ActionForm from '../../inventory/ActionForm'
import { isBad, optionsOf, specText } from '../../inventory/grn/qc'
import { qty as fmt } from '@/lib/tas'

// Why pieces are B-grade or rejected: pick one, or Other to type it (counted in reports by these words).
export const QC_REASONS = ['Scratch', 'Dent', 'Coating defect', 'Colour mismatch', 'Delamination', 'Size out of tolerance', 'Bow / bend']

// FG QC of one lot (one product of one DPR), in the FG QC pop-up: the FM/09 final tests (saved for the DPR, out of
// spec turns red and only warns), then the decision: Pass + B-grade + Reject = the good pieces, with a reason for
// B-grade or rejects. Posts to qcProduction with the same row fields as before, plus the final tests.
export default function QcCheckForm({ action, row, product, checks, final = {}, back }) {
  const [res, setRes] = useState(final.results || {})
  const [d, setD] = useState({ pass: String(row.good_qty), b: '', reject: '' })
  const [manualPass, setManualPass] = useState(false)
  const [pick, setPick] = useState('')
  const [other, setOther] = useState('')

  const goodQty = Number(row.good_qty) || 0
  const n = (k) => Number(d[k]) || 0
  const badNum = ['pass', 'b', 'reject'].some((k) => {
    const raw = String(d[k] ?? '').trim()
    if (raw === '') return false
    const v = Number(raw)
    return !Number.isInteger(v) || v < 0
  })
  const total = n('pass') + n('b') + n('reject')
  const off = total !== goodQty
  const remainForPass = goodQty - n('b') - n('reject')
  const needReason = n('b') + n('reject') > 0
  const reason = pick === 'other' ? other.trim() : pick
  const set = (code, v) => setRes((r) => ({ ...r, [code]: v }))
  const filledCount = checks.filter((c) => res[c.code] != null && res[c.code] !== '').length
  const bad = checks.filter((c) => isBad(c, product, res[c.code]))

  const onDecisionChange = (key, value) => {
    if (key === 'pass') {
      setManualPass(true)
      setD((x) => ({ ...x, pass: value }))
      return
    }
    setD((x) => {
      const next = { ...x, [key]: value }
      if (!manualPass) {
        const nextB = Number(next.b) || 0
        const nextRej = Number(next.reject) || 0
        next.pass = String(Math.max(0, goodQty - nextB - nextRej))
      }
      return next
    })
  }

  const balancePass = () => {
    setManualPass(false)
    setD((x) => ({ ...x, pass: String(Math.max(0, goodQty - (Number(x.b) || 0) - (Number(x.reject) || 0))) }))
  }

  const resetAllPass = () => {
    setManualPass(false)
    setD({ pass: String(goodQty), b: '', reject: '' })
    setPick('')
    setOther('')
    setCut(false)
  }

  // Cut the B-grade sheets to another size right away (cut_fg, migrate-028); the offcut goes to the Scrap Yard.
  const [cut, setCut] = useState(false)
  const [c, setC] = useState({ sheets: '', width: '', length: '', pieces: '', result: 'A' })
  const setc = (k) => (e) => setC((x) => ({ ...x, [k]: e.target.value }))
  const cutting = cut && n('b') > 0
  const sw = Number(product?.width) || 0
  const sl = Number(product?.length) || 0
  const k = { sheets: c.sheets === '' ? n('b') : +c.sheets || 0, w: +c.width || 0, l: +c.length || 0, pieces: +c.pieces || 0 }
  const inM2 = (k.sheets * sw * sl) / 1e6
  const outM2 = (k.pieces * k.w * k.l) / 1e6
  const cutReady = k.sheets > 0 && k.pieces > 0 && k.w > 0 && k.l > 0
  const cutProblem = !cutReady ? 'Fill the new size and the pieces made.'
    : k.sheets > n('b') || !Number.isInteger(k.sheets) ? `Sheets to cut: a whole number up to ${fmt(n('b'))}.`
      : !Number.isInteger(k.pieces) ? 'Pieces made must be a whole number.'
        : k.w > sw || k.l > sl ? `A ${k.w} × ${k.l} piece doesn't fit in a ${sw} × ${sl} sheet.`
          : outM2 - inM2 > 0.0005 ? `${k.pieces} pieces need more than ${k.sheets} sheet(s).`
            : k.w === sw && k.l === sl && c.result === 'B' ? 'Same size and still B-grade: nothing to cut.' : null

  const blocker = badNum
    ? 'Piece counts must be whole numbers (0 or more)'
    : off
      ? `Total is ${fmt(total)} of ${fmt(goodQty)} pcs — split must equal ${fmt(goodQty)}`
      : needReason && !reason
        ? `Select or type a reason for ${n('b') > 0 && n('reject') > 0 ? 'B-grade / rejected' : n('b') > 0 ? 'B-grade' : 'rejected'} pieces`
        : cutting && cutProblem
          ? cutProblem
          : null

  const footLeft = blocker ? (
    <span className="dpr-foot-msg is-warn">
      <i className="ph ph-warning-circle" />
      {blocker}
    </span>
  ) : (
    <span className="dpr-foot-msg is-ok">
      <i className="ph ph-check-circle" />
      <span>
        <b>{fmt(n('pass'))}</b> Pass → FG stock
        {n('b') > 0 && <> · <b>{fmt(n('b'))}</b> B-grade{cutting ? ` (cut ${fmt(k.sheets)})` : ''}</>}
        {n('reject') > 0 && <> · <b>{fmt(n('reject'))}</b> Reject</>}
        {filledCount > 0 && (
          <>
            {' · '}
            {bad.length > 0 ? (
              <span className="dpr-warn-txt">{bad.length} {bad.length === 1 ? 'test' : 'tests'} out of spec</span>
            ) : (
              <span>{filledCount}/{checks.length} final tests OK</span>
            )}
          </>
        )}
      </span>
    </span>
  )

  const barDenom = Math.max(goodQty, total, 1)
  const pct = (v) => `${Math.min(100, Math.max(0, (v / barDenom) * 100)).toFixed(2)}%`
  const canBalancePass = off && remainForPass >= 0 && !badNum
  const isDefaultAllPass = n('pass') === goodQty && n('b') === 0 && n('reject') === 0

  return (
    <ActionForm
      action={action}
      footLeft={footLeft}
      submit={{ label: 'Save check', icon: 'ph-seal-check', cls: 'btn btn-success', disabled: Boolean(blocker) }}
    >
      <input type="hidden" name="row" value={row.id} />
      <input type="hidden" name="production" value={row.production_id} />
      <input type="hidden" name="final_results" value={JSON.stringify(res)} />
      <input type="hidden" name={`reason_${row.id}`} value={needReason ? reason : ''} />
      {back && <input type="hidden" name="back" value={back} />}

      <div className="qc-box mb-14">
        <div className="dpr-sec-head">
          <div className="dpr-sec-title-col">
            <span className="tbl-ttl">
              <i className="ph ph-list-checks" />Final tests
              <span className="badge b-none">FM/09</span>
            </span>
            <span className="muted text-sm">Saved for {row.p?.dpr_no} · optional checks, out-of-spec highlights as warning</span>
          </div>
          <div className="dpr-sec-pills">
            {checks.length > 0 && (
              <span className={`badge ${bad.length > 0 ? 'b-bad' : filledCount === checks.length ? 'b-ok' : 'b-none'}`}>
                {bad.length > 0
                  ? `${bad.length} out of spec`
                  : filledCount > 0
                    ? `${filledCount} / ${checks.length} in spec`
                    : `${filledCount} / ${checks.length} entered`}
              </span>
            )}
            {filledCount > 0 && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRes({})}>
                Clear tests
              </button>
            )}
          </div>
        </div>
        <div className="qc-box-body">
          <div className="insp-grid qc-insp-grid">
            {checks.map((c) => {
              const v = res[c.code] ?? ''
              const red = isBad(c, product, v)
              const ok = v !== '' && !red
              const spec = specText(c, product)
              return (
                <div key={c.code} className="fg qc-field">
                  <label htmlFor={`f-${c.code}`}>{c.name}{c.unit ? <span className="muted"> ({c.unit})</span> : ''}</label>
                  {c.check_type === 'PASS_FAIL' ? (
                    <div className="qc-pf" role="group" aria-label={c.name}>
                      <button type="button" className={`btn btn-sm${v === 'PASS' ? ' btn-success' : ' btn-ghost'}`} aria-pressed={v === 'PASS'} onClick={() => set(c.code, v === 'PASS' ? '' : 'PASS')}><i className="ph ph-check" />OK</button>
                      <button type="button" className={`btn btn-sm${v === 'FAIL' ? ' btn-danger' : ' btn-ghost'}`} aria-pressed={v === 'FAIL'} onClick={() => set(c.code, v === 'FAIL' ? '' : 'FAIL')}><i className="ph ph-x" />Not OK</button>
                    </div>
                  ) : c.check_type === 'CHOICE' ? (
                    <div className={red ? 'qc-bad-pick' : ok ? 'qc-ok-pick' : undefined}>
                      <Combobox id={`f-${c.code}`} value={v} onChange={(x) => set(c.code, x || '')} placeholder="Pick…" options={optionsOf(c).map((o) => ({ value: o, label: o }))} />
                    </div>
                  ) : (
                    <input
                      id={`f-${c.code}`}
                      type={c.check_type === 'NUMBER' ? 'number' : 'text'}
                      inputMode={c.check_type === 'NUMBER' ? 'decimal' : undefined}
                      step="any"
                      placeholder={spec ? 'Enter reading…' : ''}
                      value={v}
                      onChange={(e) => set(c.code, e.target.value)}
                      className={red ? 'qc-bad' : ok ? 'qc-ok' : undefined}
                      aria-invalid={red || undefined}
                    />
                  )}
                  {spec && <span className="qc-spec">Spec: {spec}</span>}
                </div>
              )
            })}
          </div>
          {bad.length > 0 && (
            <div className="banner warn mt-10">
              <i className="ph ph-warning" />
              <span>Out of spec: {bad.map((c) => c.name).join(', ')}. Decide below how many pieces pass.</span>
            </div>
          )}
        </div>
      </div>

      <div className="qc-box">
        <div className="dpr-sec-head">
          <div className="dpr-sec-title-col">
            <span className="tbl-ttl"><i className="ph ph-seal-check" />Decision</span>
            <span className="muted text-sm">{fmt(goodQty)} good pieces from the line · B-grade or reject auto-adjusts Pass until Pass is edited</span>
          </div>
          <div className="dpr-sec-pills">
            <span className={`badge ${off || badNum ? 'b-bad' : 'b-ok'}`}>
              {fmt(total)} / {fmt(goodQty)} pcs{off ? (total < goodQty ? ` (${fmt(goodQty - total)} left)` : ` (${fmt(total - goodQty)} over)`) : ' ✓'}
            </span>
            {canBalancePass && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={balancePass}>
                Put {fmt(remainForPass)} in Pass
              </button>
            )}
            {!isDefaultAllPass && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={resetAllPass}>
                <i className="ph ph-arrow-counter-clockwise" />All Pass
              </button>
            )}
          </div>
        </div>

        <div className="qc-box-body">
          <div className="qc-dec-grid">
            {[
              ['pass', 'Pass', 'Into FG stock', 'is-pass'],
              ['b', 'B-grade', 'Sold as B-grade', 'is-b'],
              ['reject', 'Reject', 'To the Scrap Yard', 'is-rej'],
            ].map(([key, label, hint, cls]) => {
              const count = n(key)
              const share = goodQty > 0 ? Math.round((count / goodQty) * 100) : 0
              return (
                <div key={key} className={`qc-dec-card ${cls}${count > 0 ? ' is-active' : ''}`}>
                  <div className="qc-dec-top">
                    <label htmlFor={`${key}_${row.id}`}>{label}</label>
                    <span className="qc-dec-share">{share}%</span>
                  </div>
                  <input
                    id={`${key}_${row.id}`}
                    name={`${key}_${row.id}`}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    step={1}
                    value={d[key]}
                    placeholder="0"
                    onChange={(e) => onDecisionChange(key, e.target.value)}
                  />
                  <span className="qc-spec">{hint}</span>
                </div>
              )
            })}
          </div>

          <div className="qc-split-wrap">
            <div className="qc-split-bar" aria-hidden="true">
              {n('pass') > 0 && <span className="is-pass" style={{ width: pct(n('pass')) }} />}
              {n('b') > 0 && <span className="is-b" style={{ width: pct(n('b')) }} />}
              {n('reject') > 0 && <span className="is-rej" style={{ width: pct(n('reject')) }} />}
            </div>
            <p className={`text-sm${off || badNum ? ' red fw6' : ' muted'}`} role="status">
              Pass + B-grade + Reject = {fmt(total)} of {fmt(goodQty)}
              {badNum ? ' — use whole numbers (0 or more)' : off ? ' — must match' : ' ✓'}
            </p>
          </div>

          {needReason && (
            <div className="qc-subpanel mt-14">
              <div className="fgrid-2">
                <div className="fg">
                  <label htmlFor="qc-reason">Reason (B-grade / reject) <span className="req">*</span></label>
                  <Combobox
                    id="qc-reason"
                    value={pick}
                    onChange={(v) => setPick(v || '')}
                    placeholder="Pick a reason…"
                    wide
                    options={[...QC_REASONS.map((r) => ({ value: r, label: r })), { value: 'other', label: 'Other', sub: 'Type the reason yourself' }]}
                  />
                </div>
                {pick === 'other' && (
                  <div className="fg">
                    <label htmlFor="qc-other">Type the reason <span className="req">*</span></label>
                    <input id="qc-other" value={other} onChange={(e) => setOther(e.target.value)} placeholder="Describe defect or issue…" autoFocus />
                  </div>
                )}
              </div>
            </div>
          )}

          {n('b') > 0 && (
            <div className="qc-subpanel mt-14">
              <label className="d-flex ai-c gap-6 fw6" style={{ cursor: 'pointer' }}>
                <input type="checkbox" name="cut" value="1" checked={cut} onChange={(e) => setCut(e.target.checked)} style={{ width: 'auto' }} />
                <i className="ph ph-scissors" />Cut the B-grade sheets to another size
              </label>
              {cutting && (
                <>
                  <div className="fgrid-3 mt-10">
                    <div className="fg">
                      <label htmlFor="cut_sheets">Sheets to cut</label>
                      <input id="cut_sheets" name="cut_sheets" type="number" inputMode="numeric" min={1} max={n('b')} step={1} value={c.sheets} placeholder={String(n('b'))} onChange={setc('sheets')} />
                      <span className="qc-spec">Each {sw} × {sl} mm</span>
                    </div>
                    <div className="fg">
                      <label htmlFor="cut_width">New width (mm) <span className="req">*</span></label>
                      <input id="cut_width" name="cut_width" type="number" inputMode="numeric" min={1} max={sw || undefined} value={c.width} onChange={setc('width')} />
                    </div>
                    <div className="fg">
                      <label htmlFor="cut_length">New length (mm) <span className="req">*</span></label>
                      <input id="cut_length" name="cut_length" type="number" inputMode="numeric" min={1} max={sl || undefined} value={c.length} onChange={setc('length')} />
                    </div>
                    <div className="fg">
                      <label htmlFor="cut_pieces">Pieces made <span className="req">*</span></label>
                      <input id="cut_pieces" name="cut_pieces" type="number" inputMode="numeric" min={1} step={1} value={c.pieces} onChange={setc('pieces')} />
                    </div>
                    <div className="fg span2">
                      <span className="lbl">New pieces become</span>
                      <input type="hidden" name="cut_result" value={c.result} />
                      <div className="qc-pf" role="group" aria-label="New pieces become" style={{ maxWidth: 280 }}>
                        <button type="button" className={`btn btn-sm${c.result === 'A' ? ' btn-success' : ' btn-ghost'}`} aria-pressed={c.result === 'A'} onClick={() => setC((x) => ({ ...x, result: 'A' }))}><i className="ph ph-seal-check" />New A-grade</button>
                        <button type="button" className={`btn btn-sm${c.result === 'B' ? ' btn-warn' : ' btn-ghost'}`} aria-pressed={c.result === 'B'} onClick={() => setC((x) => ({ ...x, result: 'B' }))}>Still B-grade</button>
                      </div>
                      <span className="qc-spec">{c.result === 'A' ? 'Into FG stock as A-grade: the cut took the mark away' : 'Into FG stock as B-grade'}</span>
                    </div>
                  </div>
                  <div className={`banner ${cutReady && cutProblem ? 'error' : 'info'} mt-10`} role="status">
                    <i className={`ph ${cutReady && cutProblem ? 'ph-warning-circle' : 'ph-calculator'}`} />
                    <span>{cutProblem || <>{fmt(k.sheets)} sheet(s) = <b>{inM2.toFixed(2)} m²</b> · {fmt(k.pieces)} pieces of {k.w} × {k.l} = <b>{outM2.toFixed(2)} m²</b> · offcut <b>{Math.max(0, inM2 - outM2).toFixed(2)} m²</b> to the Scrap Yard</>}</span>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </ActionForm>
  )
}
