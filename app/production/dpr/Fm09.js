import { SHIFTS } from '@/lib/production'
import { dmy, qty, storeLabel } from '@/lib/tas'
import { ConfirmButton, DocView, Modal } from '../../ui'
import { FM09_COLS, FM09_FINAL, FM09_ROWS, QC_ADDRESS, QC_COMPANY } from '@/lib/qcFormats'
import { isBad, shown, specText } from '../../inventory/grn/qc'
import { deleteInspection, saveInspection } from '../actions'
import InspectionForm from './InspectionForm'

// FM/09 Online / Final Inspection Report on a production entry (migrate-035). insp = { readings, checks, forms }.
// Batch numbers come from the DPR's own stock use (migrate-034): top coil, bottom coil and core lines.
const LAYERS = [['CORE', 'Core'], ['TOP_COIL', 'Top coil'], ['BOTTOM_COIL', 'Bottom coil']]

export function fm09Parts(dpr, used, insp) {
  const products = [...new Map((dpr.items || []).filter((i) => i.f).map((i) => [i.f.id, i.f])).values()]
  const productOf = Object.fromEntries(products.map((p) => [p.id, p]))
  const online = insp.checks.filter((c) => c.form === 'FG_ONLINE')
  const final = insp.checks.filter((c) => c.form === 'FG_FINAL')
  const readings = insp.readings.filter((r) => r.kind === 'ONLINE').sort((a, b) => String(a.reading_time).localeCompare(String(b.reading_time)))
  const finalRow = insp.readings.find((r) => r.kind === 'FINAL')
  const batches = LAYERS.map(([layer, label]) => {
    const mats = new Set((dpr.consumptions || []).filter((c) => c.layer_type === layer).map((c) => c.material_id))
    const nos = [...new Set((used || []).filter((u) => mats.has(u.material_id) && u.batch_no).map((u) => (u.batch_no === 'OPENING' ? 'Opening' : u.batch_no)))]
    return [label, nos.join(', ') || '—']
  })
  return { products, productOf, online, final, readings, finalRow, batches }
}

export function Fm09Card({ dpr, used, insp }) {
  if (!insp) {
    return <div className="banner warn mt-16"><i className="ph ph-warning" /><span>Run <b>migrate-035.sql</b> in Supabase to record the line inspection (FM/09) here.</span></div>
  }
  const { products, productOf, online, final, readings, finalRow, batches } = fm09Parts(dpr, used, insp)
  const cell = (c, r) => {
    const v = r?.results?.[c.code]
    const bad = isBad(c, productOf[r?.fg_item_id], v)
    return v == null || v === '' ? <span className="muted">—</span> : <span className={bad ? 'red fw6' : undefined}>{shown(c, v)}</span>
  }
  return (
    <div className="card mt-16">
      <div className="tbl-top">
        <div>
          <h2 className="tbl-ttl"><i className="ph ph-clipboard-text" />Line inspection <span className="badge b-none">FM/09</span></h2>
          <span className="muted text-sm">{batches.map(([l, n]) => `${l} batch: ${n}`).join(' · ')}</span>
        </div>
        <div className="tbl-filters">
          {(readings.length > 0 || finalRow) && <DocView href={`/production/qc/report?dpr=${dpr.id}`} icon="ph-seal-check" label="QC report" title={`${dpr.dpr_no} · Online / final inspection report`} cls="btn btn-ghost btn-sm" />}
          {/* Final tests are done with the FG QC check of this DPR's lots; here they only show. */}
          <Modal title={`Add reading · ${dpr.dpr_no}`} icon="ph-plus" label="Add reading" btnIcon="ph-plus" btnClass="btn btn-primary btn-sm" size="large">
            <InspectionForm action={saveInspection} productionId={dpr.id} kind="ONLINE" checks={online} products={products} />
          </Modal>
        </div>
      </div>
      <div className="tbl-wrap">
        {readings.length ? (
          <table className="tbl tbl-sm qc-tbl">
            <thead>
              <tr>
                <th>Testing property</th><th>Spec</th>
                {readings.map((r) => (
                  <th key={r.id} className="r">
                    <span className="d-flex ai-c gap-6" style={{ justifyContent: 'flex-end' }}>
                      {r.reading_time}{r.f?.code && <span className="muted"> · {r.f.code}</span>}
                      <form action={deleteInspection}>
                        <input type="hidden" name="id" value={r.id} />
                        <ConfirmButton type="submit" className="btn-link danger" message={`Remove the ${r.reading_time} reading?`} aria-label={`Remove the ${r.reading_time} reading`}><i className="ph ph-trash" /></ConfirmButton>
                      </form>
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {online.map((c) => (
                <tr key={c.code}>
                  <td>{c.name}{c.unit ? <span className="muted"> ({c.unit})</span> : ''}</td>
                  <td className="text-xs muted">{specText(c, productOf[readings[0]?.fg_item_id]) || '—'}</td>
                  {readings.map((r) => <td key={r.id} className="r">{cell(c, r)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        ) : <div className="empty" style={{ padding: 20 }}><p className="muted">No readings yet. Press <b>Add reading</b> at each check time.</p></div>}
      </div>
      {finalRow && (
        <div className="tbl-wrap" style={{ borderTop: '1px solid var(--border)' }}>
          <table className="tbl tbl-sm">
            <thead><tr><th>Final test (from FG QC)</th><th>Spec</th><th className="r">Result</th></tr></thead>
            <tbody>
              {final.map((c) => (
                <tr key={c.code}><td>{c.name}{c.unit ? <span className="muted"> ({c.unit})</span> : ''}</td><td className="text-xs muted">{specText(c, {}) || '—'}</td><td className="r">{cell(c, finalRow)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// FM/09 exactly as the paper form (A4 landscape): one row per check time, the final tests band, batch numbers, signs.
export function Fm09Print({ dpr, used, insp }) {
  if (!insp) return null
  const { productOf, readings, finalRow, batches } = fm09Parts(dpr, used, insp)
  const form = insp.forms.FG_ONLINE || { doc_no: 'TAS/ACP/QC/FM/09', title: 'ONLINE/FINAL INSPECTION REPORT (ACP PANEL)' }
  const byCode = Object.fromEntries(insp.checks.map((c) => [c.code, c]))
  const val = (r, code) => {
    const c = byCode[code]
    const v = r?.results?.[code]
    if (!c || v == null || v === '') return ''
    return <span className={isBad(c, productOf[r.fg_item_id], v) ? 'qcs-bad' : undefined}>{shown(c, v)}</span>
  }
  const cell = (r, src) => !r ? '' : src === 'time' ? r.reading_time : src === 'model' ? (productOf[r.fg_item_id]?.color_name || r.f?.code || '')
    : Array.isArray(src) ? src.map((k) => val(r, k)).reduce((a, b) => (a && b ? <>{a} / {b}</> : a || b), '') : src ? val(r, src) : ''
  const rows = [...readings, ...Array(Math.max(0, FM09_ROWS - readings.length)).fill(null)]
  const codes = (dpr.items || []).map((i) => i.f?.code || '').join(' ')
  const core = batches[0][1] === '—' ? '' : batches[0][1]
  const remarks = [...readings, finalRow].filter((r) => r?.remarks).map((r) => `${r.reading_time || 'Final'}: ${r.remarks}`).join(' · ')
  return (
    <div className="qc-report qcs-land">
      <div className="doc qcs" style={{ '--qcs-head': '#c4d79b' }}>
        <table className="qcs-t">
          <colgroup>{[19.9, 16.4, 16, 17, 16.3, 14.9, 14, 13, 13.6, 18.1, 19.4, 15.6, 13, 26.3, 22.3, 26.3, 29.3].map((w, i) => <col key={i} style={{ width: `${(w / 311.4) * 100}%` }} />)}</colgroup>
          <tbody>
            <tr><td colSpan={2} rowSpan={3} className="qcs-logo"><img src="/tas-logo.png" alt="TAS" /></td><td colSpan={14} className="qcs-co">{QC_COMPANY}</td><td className="qcs-b qcs-l">Doc No:</td></tr>
            <tr><td colSpan={14} className="qcs-addr">{QC_ADDRESS}</td><td className="qcs-b qcs-l">{form.doc_no}</td></tr>
            <tr><td colSpan={14} className="qcs-c qcs-b">{form.title.replace(/ · FINAL TESTS$/, '')}</td><td className="qcs-b qcs-l">Page&nbsp;&nbsp; 01 of 01</td></tr>
            <tr><td colSpan={17} className="qcs-issue"><span>Issue No:01</span><span>Revision No:00</span><span>Revision Date:</span><span>Issue Date:01.01.2026</span></td></tr>
            <tr className="qcs-red">
              <td colSpan={3} className="qcs-c">DATE:- <b className="qcs-v">{dmy(dpr.prod_date)}</b></td><td colSpan={2} />
              <td className="qcs-c">SHIFT:-</td><td colSpan={2} className="qcs-v">{SHIFTS[dpr.shift]}</td><td />
              <td className="qcs-c">LINE NO:-</td><td colSpan={3} className="qcs-v">{storeLabel(dpr.line)}</td>
              <td colSpan={2} className="qcs-c">Customer Specs:</td><td colSpan={2} className="qcs-v">{[...new Set((dpr.items || []).map((i) => i.f?.code).filter(Boolean))].join(', ')}</td>
            </tr>
            <tr className="qcs-head">
              {FM09_COLS.map(([h, sub], i) => (h == null ? null
                : <td key={i} colSpan={FM09_COLS[i + 1]?.[0] === null ? 2 : 1} rowSpan={sub ? 1 : 2}>{h}</td>))}
            </tr>
            <tr className="qcs-head">{FM09_COLS.filter(([, sub]) => sub).map(([, sub], i) => <td key={i}>{sub}</td>)}</tr>
            {rows.map((r, n) => <tr key={r?.id ?? `e${n}`} className="qcs-fg-row">{FM09_COLS.map(([, , src], i) => <td key={i} className="qcs-c">{cell(r, src)}</td>)}</tr>)}
            <tr className="qcs-final">{FM09_FINAL.map(([label, , cs], i) => <td key={i} colSpan={cs}>{label}</td>)}</tr>
            <tr className="qcs-fg-row">{FM09_FINAL.map(([, code, cs], i) => <td key={i} colSpan={cs} className="qcs-c">{code ? val(finalRow, code) : ''}</td>)}</tr>
            <tr className="qcs-red qcs-batch">
              <td colSpan={11}>FR3 (FRB1) Core batch number:- <b className="qcs-v">{/FRB1|FR3/.test(codes) ? core : ''}</b><br />FRA2 Core batch number:- <b className="qcs-v">{/FRA2/.test(codes) ? core : ''}</b></td>
              <td colSpan={6}>Top coil batch numbers:- <b className="qcs-v">{batches[1][1] === '—' ? '' : batches[1][1]}</b><br />Bottom coil batch numbers:- <b className="qcs-v">{batches[2][1] === '—' ? '' : batches[2][1]}</b></td>
            </tr>
            {remarks && <tr><td colSpan={17} className="qcs-l">Remarks: {remarks}</td></tr>}
            <tr className="qcs-sign"><td colSpan={17}><span>QC Inspector</span><span>QC Manager</span></td></tr>
          </tbody>
        </table>
      </div>
    </div>
  )
}
