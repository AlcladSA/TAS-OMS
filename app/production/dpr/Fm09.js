import { SHIFTS } from '@/lib/production'
import { dmy, qty, storeLabel } from '@/lib/tas'
import { Modal } from '../../ui'
import Slip from '../../inventory/Slip'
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
                        <button type="submit" className="btn-link danger" aria-label={`Remove the ${r.reading_time} reading`}><i className="ph ph-trash" /></button>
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

// The paper layout: one row per property, one column per check time; the final tests and batch numbers below.
export function Fm09Print({ dpr, used, insp, s }) {
  if (!insp) return null
  const { productOf, online, final, readings, finalRow, batches } = fm09Parts(dpr, used, insp)
  const form = insp.forms.FG_ONLINE || { doc_no: 'TAS/ACP/QC/FM/09', title: 'ONLINE/FINAL INSPECTION REPORT (ACP PANEL)' }
  const cols = readings.length ? readings : [null]
  const v = (c, r) => (r ? `${shown(c, r.results?.[c.code])}${isBad(c, productOf[r.fg_item_id], r.results?.[c.code]) ? ' ✕' : ''}` : '')
  return (
    <div className="qc-report">
      <Slip
        s={s} fno={form.doc_no} title={form.title}
        meta={[['DATE', dmy(dpr.prod_date)], ['SHIFT', SHIFTS[dpr.shift]], ['LINE NO', storeLabel(dpr.line)], ['DPR NO.', dpr.dpr_no]]}
        party={[
          ['SHADE / MODEL', [...new Set(readings.map((r) => r.f?.code).filter(Boolean))].length ? [...new Set(readings.map((r) => r.f?.code).filter(Boolean))] : (dpr.items || []).map((i) => i.f?.code)],
          ['BATCH NUMBERS', batches.map(([l, n]) => `${l}: ${n}`)],
        ]}
        heads={['TESTING PROPERTY', 'SPEC', ...cols.map((r) => (r ? r.reading_time : 'TIME'))]}
        rows={[
          ...online.map((c) => [`${c.name}${c.unit ? ` (${c.unit})` : ''}`, specText(c, productOf[readings[0]?.fg_item_id]), ...cols.map((r) => v(c, r))]),
          ['FINAL TESTS', '', ...cols.map(() => '')],
          ...final.map((c) => [`${c.name}${c.unit ? ` (${c.unit})` : ''}`, specText(c, {}), v(c, finalRow), ...cols.slice(1).map(() => '')]),
        ]}
        notes={[...readings, finalRow].filter((r) => r?.remarks).map((r) => `${r.reading_time || 'Final'}: ${r.remarks}`).join(' · ') || null}
        signs={['QC Inspector', 'QC Manager']}
      />
    </div>
  )
}
