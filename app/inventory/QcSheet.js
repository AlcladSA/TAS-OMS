import { QC_ADDRESS, QC_COMPANY, QC_SHEETS } from '@/lib/qcFormats'
import { dmy, qty } from '@/lib/tas'
import { isBad, rangeOf, shown } from './grn/qc'

// Every batch of a checked GRN as its format's sheet, one printed page each. grn needs po, items (with m) and
// invoice_no; checks: all qc_checks; forms: qc_forms by code. Materials without a format print nothing.
export function qcSheets(grn, batches, checks, forms) {
  const itemOf = Object.fromEntries((grn.items || []).map((i) => [i.id, i]))
  return (batches || []).map((b) => {
    const i = itemOf[b.grn_item_id]
    const form = forms[i?.m?.qc_form]
    if (!form) return null
    return (
      <div key={b.id} className="qc-report">
        <QcSheet
          form={form} checks={(checks || []).filter((c) => c.form === form.code)} m={i.m} results={b.results}
          head={{
            receiving: dmy(grn.grn_date), report: grn.qc_at ? dmy(grn.qc_at) : '', vendor: grn.po?.vendor_name,
            spec: `${i.m.name} (${i.m.code})`, invoice: grn.invoice_no || '',
            batch: b.batch_no === 'OPENING' ? 'Opening stock' : b.batch_no, vendorBatch: b.supplier_batch || '',
            qty: `${qty(b.qty)} ${i.m.uom || ''}`,
          }}
          remarks={`${grn.grn_no} · ${grn.po?.po_no || ''} · ${b.rejected_qty > 0 ? `Rejected ${qty(b.rejected_qty)} ${i.m.uom || ''}: ${b.reason || ''}. Accepted ${qty(b.qty - b.rejected_qty)}.` : 'Accepted in full.'}`}
          testedBy={grn.qc_by}
        />
      </div>
    )
  }).filter(Boolean)
}

// One incoming inspection report (FM/01-08) laid out exactly like the paper format, filled from a GRN batch.
// form: qc_forms row; checks: that form's qc_checks; m: the material (for size-based ranges); results: batch.results;
// head: { receiving, report, vendor, spec, invoice, batch (TAS batch), vendorBatch (supplier's batch / coil no), qty }. Out-of-spec results print red with "Out of spec".
export default function QcSheet({ form, checks, m, results = {}, head, remarks, testedBy }) {
  const sheet = QC_SHEETS[form.code]
  if (!sheet) return null
  const byCode = Object.fromEntries(checks.map((c) => [c.code, c]))
  const result = (cell, i) => {
    const c = byCode[cell.res]
    const v = results?.[cell.res]
    const bad = c && isBad(c, m, v)
    return [
      <td key={`r${i}`} colSpan={2} rowSpan={cell.rs} className={`qcs-res${bad ? ' qcs-bad' : ''}`}>{c ? shown(c, v) : ''}</td>,
      <td key={`k${i}`} rowSpan={cell.rs}>{[cell.remark, bad && 'Out of spec'].filter(Boolean).join(' · ')}</td>,
    ]
  }
  return (
    <div className="doc qcs" style={{ '--qcs-head': sheet.head }}>
      <table className="qcs-t">
        <colgroup>{[23, 11.5, 8, 8.5, 9.5, 21, 8.5, 10].map((w, i) => <col key={i} style={{ width: `${w}%` }} />)}</colgroup>
        <tbody>
          <tr>
            <td rowSpan={4} className="qcs-logo"><img src="/tas-logo.png" alt="TAS" /></td>
            <td colSpan={5} className="qcs-co">{QC_COMPANY}</td>
            <td colSpan={2} rowSpan={2} className="qcs-b">Doc No:</td>
          </tr>
          <tr><td colSpan={5} className="qcs-addr">{QC_ADDRESS}</td></tr>
          <tr><td colSpan={5} className="qcs-c qcs-b">QUALITY FORMS &amp; FORMATS</td><td colSpan={2} className="qcs-b">{form.doc_no}</td></tr>
          <tr><td colSpan={5} className="qcs-c qcs-b">{form.title}</td><td colSpan={2}>Page&nbsp;&nbsp; 01 of 01</td></tr>
          <tr>
            <td colSpan={8} className="qcs-issue">
              <span>Issue No.01</span><span>Revision No. {sheet.rev}</span><span>Issue Date: 01.01.2026</span><span>Rev. Date:</span>
            </td>
          </tr>
          <tr><th>Date of receiving</th><td colSpan={4}>{head.receiving}</td><th>Report Date:</th><td colSpan={2}>{head.report}</td></tr>
          <tr><th>Vendor</th><td colSpan={4}>{head.vendor}</td><th>{sheet.spec || ''}</th><td colSpan={2}>{sheet.spec ? head.spec : ''}</td></tr>
          {/* TAS batch on the left; the vendor's own batch / coil no in the paper's blank box on the right. */}
          <tr><th>Vendor DO / Invoice No.</th><td colSpan={4}>{head.invoice}</td><td colSpan={3} /></tr>
          <tr><th>Batch Number (TAS)</th><td colSpan={4}>{head.batch}</td><th>Vendor Batch No.:</th><td colSpan={2}>{head.vendorBatch}</td></tr>
          <tr><th>Received QTY</th><td colSpan={4}>{head.qty}</td><td colSpan={3} /></tr>
          <tr className="qcs-head">
            <td>TESTING PROPERTIES</td><td>METHOD</td><td>UNIT</td><td>MIN. RANGE</td><td>MAX. RANGE</td><td colSpan={2}>TEST RESULTS</td><td>REMARKS</td>
          </tr>
          {sheet.rows.map((row, r) => {
            // A size-based check (e.g. ± 10 % of the ordered thickness) prints its worked-out min and max for this
            // material in the MIN / MAX columns, in place of the paper format's wording.
            const c = byCode[row.find((x) => x.res)?.res]
            const range = c?.ref && row[3]?.text != null && row[4]?.text != null && row[3].cs === 1 && row[4].cs === 1 ? rangeOf(c, m) : null
            return (
            <tr key={r} className="qcs-row">
              {row.flatMap((cell, i) => (
                cell.text != null ? <td key={i} colSpan={cell.cs} rowSpan={cell.rs} className={cell.left ? 'qcs-l' : 'qcs-c'}>{range && (i === 3 || i === 4) ? qty(range[i - 3]) : cell.text}</td>
                  : cell.head ? [<td key={i} colSpan={2} className="qcs-c qcs-b">{cell.head}</td>, <td key={`h${i}`} />]
                    : cell.res !== undefined ? (cell.res ? result(cell, i) : [<td key={i} colSpan={2} />, <td key={`b${i}`} />])
                      : null
              ))}
            </tr>
            )
          })}
          <tr className="qcs-rem"><th className="qcs-l">Remarks:</th><td colSpan={7}>{remarks}</td></tr>
          <tr className="qcs-sign"><td colSpan={8}><span>Tested By{testedBy ? ` (${testedBy})` : ''}</span><span>Approved By</span></td></tr>
        </tbody>
      </table>
    </div>
  )
}
