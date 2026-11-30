import Link from 'next/link'
import { day, dmy, qty } from '@/lib/tas'
import { PrintButton, RouteDialog } from '../../ui'
import { qcGRN } from '../actions'
import ActionForm from '../ActionForm'
import Slip from '../Slip'
import GrnQcForm from './GrnQcForm'
import { isBad, minMaxOf, resultText, shown } from './qc'

// checks: inspection-format checks (migrate-030 / 031), null before 031 runs (then the simple QC form shows);
// batches: this GRN's batch rows once checked; forms: inspection formats by code; prev: earlier batches per material.
export default function GRNDialog({ grn, s, me, closeHref, checks = null, batches = [], forms = {}, prev = {} }) {
  if (!grn) return null
  grn.items?.sort((a, b) => a.id - b.id)
  const qc = grn.status === 'DONE'
  const byItem = {}
  for (const b of batches) (byItem[b.grn_item_id] ??= []).push(b)
  const itemOf = Object.fromEntries(grn.items.map((i) => [i.id, i]))
  const checksOf = (i) => (checks || []).filter((c) => c.form === i?.m?.qc_form)

  // One incoming inspection report per batch, laid out like the company's format (TAS/ACP/QC/FM/01..08).
  const reports = batches.map((b) => {
    const i = itemOf[b.grn_item_id]
    const form = forms[i?.m?.qc_form]
    if (!form) return null
    return (
      <div key={b.id} className="qc-report">
        <Slip
          s={s} fno={form.doc_no || form.code} title={form.title}
          meta={[['DATE OF RECEIVING', dmy(grn.grn_date)], ['REPORT DATE', grn.qc_at ? dmy(grn.qc_at) : ''], ['BATCH NUMBER', b.batch_no], ['RECEIVED QTY', `${qty(b.qty)} ${i?.m?.uom || ''}`]]}
          party={[
            ['VENDOR', [grn.po?.vendor_name, `Vendor DO / Invoice No.: ${grn.invoice_no || '—'}`, b.supplier_batch && `Supplier batch: ${b.supplier_batch}`]],
            ['MATERIAL', [i?.m?.name, i?.m?.code, `${grn.grn_no} · ${grn.po?.po_no || ''}`, form.issue]],
          ]}
          heads={['TESTING PROPERTIES', 'METHOD', 'UNIT', 'MIN. RANGE', 'MAX. RANGE', 'TEST RESULTS', 'REMARKS']}
          rows={checksOf(i).map((c) => {
            const [lo, hi] = minMaxOf(c, i?.m)
            const v = b.results?.[c.code]
            return [c.name, c.method || '', c.unit || '', lo === '' && hi === '' ? c.spec || '' : lo, hi, shown(c, v), isBad(c, i?.m, v) ? 'Out of spec' : '']
          })}
          notes={b.rejected_qty > 0 ? `Rejected ${qty(b.rejected_qty)} ${i?.m?.uom || ''}: ${b.reason || ''}. Accepted ${qty(b.qty - b.rejected_qty)}.` : 'Accepted in full.'}
          signs={[`Tested By${grn.qc_by ? ` (${grn.qc_by})` : ''}`, 'Approved By']}
        />
      </div>
    )
  }).filter(Boolean)

  const footer = (
    <>
      
      {grn.po && (
        <Link prefetch={false} href={`/inventory/po?view=${grn.po.id}`} className="btn btn-ghost">
          <i className="ph ph-shopping-cart" />View {grn.po.po_no}
        </Link>
      )}
    </>
  )

  const slip = (
    <Slip
      s={s}
      fno="F.NO:-TAS/STR/01"
      title="GOODS RECEIPT NOTE"
      meta={[
        ['DATE', dmy(grn.grn_date)],
        ['GRN NO.', grn.grn_no],
        ['PO NO.', grn.po?.po_no],
        ['INVOICE NO.', grn.invoice_no],
      ]}
      party={[
        ['RECEIVED FROM', [grn.po?.vendor_name, grn.po?.vendor?.address, grn.po?.vendor?.vat_no && `VAT NO:- ${grn.po.vendor.vat_no}`]],
        ['RECEIVED INTO', [grn.store?.name, `Plant ${grn.store?.plant_code}`, `Received by ${grn.by_name}`]],
      ]}
      heads={batches.length ? ['MATERIAL', 'BATCH NO', 'SUPPLIER BATCH', 'UOM', 'RECEIVED', 'ACCEPTED', 'REJECTED'] : ['MATERIAL', 'CODE', 'UOM', 'RECEIVED', 'ACCEPTED', 'REJECTED']}
      rows={batches.length ? batches.map((b) => {
        const i = itemOf[b.grn_item_id]
        const res = resultText(checksOf(i), b.results)
        return [
          [i?.m?.name, res, b.reason && `Rejected: ${b.reason}`].filter(Boolean).join(' · '),
          b.batch_no, b.supplier_batch || '—', i?.m?.uom, qty(b.qty), qty(b.qty - b.rejected_qty), qty(b.rejected_qty),
        ]
      }) : grn.items.map((i) => [
        i.qc_remarks ? `${i.m?.name} (${i.qc_remarks})` : i.m?.name,
        i.m?.code,
        i.m?.uom,
        qty(i.qty),
        qc ? qty(i.accepted_qty) : 'QC pending',
        qc ? qty(i.rejected_qty) : '',
      ])}
      notes={grn.notes}
      signs={['Store Incharge', `QC Inspector${grn.qc_by ? ` (${grn.qc_by})` : ''}`]}
    />
  )

  return (
    <RouteDialog
      print={grn.grn_no}
      key={grn.id}
      icon="ph-seal-check"
      title={
        <>
          GRN {grn.grn_no}{' '}
          <span className={`badge ${qc ? 'b-ok' : 'b-warn'}`}>
            {qc ? `Checked · ${grn.qc_by || 'QC'}` : 'Waiting to be checked'}
          </span>
        </>
      }
      footer={footer}
      closeHref={closeHref}
    >
      <div className="no-print">
        {/* ── Receipt Details Summary ── */}
        <div className="card mb-16">
          <div className="tbl-top">
            <h2 className="tbl-ttl"><i className="ph ph-info" />Receipt Details</h2>
          </div>
          <div className="fgrid-4" style={{ padding: '0 16px 16px' }}>
            <div>
              <span className="muted text-xs">Receipt Date</span>
              <div className="fw6">{day(grn.grn_date)}</div>
            </div>
            <div>
              <span className="muted text-xs">PO Number</span>
              <div className="fw6">
                {grn.po ? (
                  <Link prefetch={false} href={`/inventory/po?view=${grn.po.id}`} className="qno">
                    {grn.po.po_no}
                  </Link>
                ) : '—'}
              </div>
            </div>
            <div>
              <span className="muted text-xs">Vendor</span>
              <div className="fw6">{grn.po?.vendor_name || '—'}</div>
            </div>
            <div>
              <span className="muted text-xs">Store &amp; Plant</span>
              <div className="fw6">{grn.store?.name} <span className="muted text-xs">({grn.store?.plant_code})</span></div>
            </div>
            {grn.invoice_no && (
              <div>
                <span className="muted text-xs">Invoice No</span>
                <div className="fw6">{grn.invoice_no}</div>
              </div>
            )}
            <div>
              <span className="muted text-xs">Received By</span>
              <div className="fw6">{grn.by_name || '—'}</div>
            </div>
            {qc && grn.qc_by && (
              <div>
                <span className="muted text-xs">QC Checked By</span>
                <div className="fw6">{grn.qc_by} {grn.qc_date ? `· ${day(grn.qc_date)}` : ''}</div>
              </div>
            )}
          </div>
          {grn.notes && (
            <div style={{ padding: '0 16px 14px', borderTop: '1px solid var(--border)' }}>
              <span className="muted text-xs d-block mt-10">Notes</span>
              <span className="text-sm">{grn.notes}</span>
            </div>
          )}
        </div>

        {/* ── Inspection Form: batch rows + checklist (migrate-030); the simple form until it runs ── */}
        {!qc && checks && (
          <GrnQcForm action={qcGRN} grnId={grn.id} storeName={grn.store?.name} items={grn.items} checks={checks} forms={forms} prev={prev} />
        )}
        {!qc && !checks && (
          <div className="banner warn mb-16"><i className="ph ph-warning" /><span>Run <b>migrate-030.sql</b> and <b>migrate-031.sql</b> in Supabase to check goods with the incoming inspection formats and assign batches.</span></div>
        )}
        {!qc && !checks && (
          <ActionForm
            action={qcGRN}
            className="card"
            submit={{ label: 'Save check', icon: 'ph-seal-check', cls: 'btn btn-success' }}
          >
            <input type="hidden" name="id" value={grn.id} />
            <div className="tbl-top">
              <div>
                <h2 className="tbl-ttl"><i className="ph ph-seal-check" />Check the goods</h2>
                <span className="muted text-sm d-block mt-2">
                  Enter what failed inspection; the rest goes into {grn.store?.name}. Rejected quantity goes back on the PO as pending.
                </span>
              </div>
            </div>
            <div className="tbl-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th style={{ width: '38%' }}>Material</th>
                    <th className="r" style={{ width: '16%' }}>Received</th>
                    <th className="r" style={{ width: '18%' }}>Rejected</th>
                    <th>Reason (if rejected)</th>
                  </tr>
                </thead>
                <tbody>
                  {grn.items.map((i) => (
                    <tr key={i.id}>
                      <td data-label="Material">
                        <span className="mat-name">{i.m?.name}</span>
                        <span className="mat-sub">{i.m?.code}</span>
                      </td>
                      <td className="num fw6" data-label="Received">
                        {qty(i.qty)} <span className="muted text-xs">{i.m?.uom}</span>
                      </td>
                      <td className="r" data-label="Rejected">
                        <input type="hidden" name="item" value={i.id} />
                        <input
                          className="qty"
                          style={{ width: 110, textAlign: 'right' }}
                          name={`rej_${i.id}`}
                          type="number"
                          inputMode="decimal"
                          step="any"
                          min={0}
                          max={i.qty}
                          defaultValue={0}
                          aria-label={`Rejected ${i.m?.name}`}
                        />
                      </td>
                      <td data-label="Reason">
                        <input
                          name={`rem_${i.id}`}
                          placeholder="Dent, wrong colour, thickness out…"
                          aria-label={`Reason ${i.m?.name}`}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </ActionForm>
        )}

        {/* ── Checked Items Summary Table: when QC is done ── */}
        {qc && (
          <div className="card">
            <div className="tbl-top">
              <h2 className="tbl-ttl">
                <i className="ph ph-package" />Received Items <span className="badge b-none">{grn.items.length}</span>
              </h2>
            </div>
            <div className="tbl-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Material</th>
                    <th>Code</th>
                    <th>UoM</th>
                    <th className="r">Received</th>
                    <th className="r">Accepted</th>
                    <th className="r">Rejected</th>
                    <th>QC Remarks</th>
                  </tr>
                </thead>
                <tbody>
                  {grn.items.map((i) => (
                    <tr key={i.id}>
                      <td data-label="Material"><span className="mat-name">{i.m?.name}</span></td>
                      <td data-label="Code">{i.m?.code}</td>
                      <td data-label="UoM">{i.m?.uom}</td>
                      <td className="num" data-label="Received">{qty(i.qty)}</td>
                      <td className="num fw6" data-label="Accepted" style={{ color: 'var(--btn-ok)' }}>{qty(i.accepted_qty)}</td>
                      <td className={`num${i.rejected_qty > 0 ? ' red fw6' : ' muted'}`} data-label="Rejected">
                        {i.rejected_qty > 0 ? qty(i.rejected_qty) : 0}
                      </td>
                      <td data-label="QC Remarks">{i.qc_remarks || <span className="muted">—</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ── Batches with their check results (migrate-030) ── */}
        {qc && batches.length > 0 && (
          <div className="card mt-16">
            <div className="tbl-top">
              <h2 className="tbl-ttl"><i className="ph ph-barcode" />Batches <span className="badge b-none">{batches.length}</span></h2>
            </div>
            <div className="tbl-wrap">
              <table className="tbl">
                <thead>
                  <tr><th>Batch no</th><th>Material</th><th>Supplier batch</th><th className="r">Qty</th><th className="r">Rejected</th><th>Checks</th><th>Reason</th></tr>
                </thead>
                <tbody>
                  {batches.map((b) => {
                    const i = itemOf[b.grn_item_id]
                    const cs = checksOf(i).filter((c) => b.results?.[c.code] != null && b.results[c.code] !== '')
                    return (
                      <tr key={b.id}>
                        <td className="fw6 nowrap" data-label="Batch no">{b.batch_no}</td>
                        <td data-label="Material"><span className="mat-name">{i?.m?.name}</span><span className="mat-sub">{i?.m?.code}</span></td>
                        <td data-label="Supplier batch">{b.supplier_batch || <span className="muted">—</span>}</td>
                        <td className="num" data-label="Qty">{qty(b.qty)} <span className="muted text-xs">{i?.m?.uom}</span></td>
                        <td className={`num${b.rejected_qty > 0 ? ' red fw6' : ' muted'}`} data-label="Rejected">{qty(b.rejected_qty)}</td>
                        <td className="text-sm" data-label="Checks">
                          {cs.length ? cs.map((c, n) => {
                            const v = b.results[c.code]
                            const bad = isBad(c, i?.m, v)
                            return (
                              <span key={c.code} className={bad ? 'red fw6' : undefined}>
                                {n > 0 && <span className="muted"> · </span>}
                                {c.name} {shown(c, v)}
                              </span>
                            )
                          }) : <span className="muted">—</span>}
                        </td>
                        <td data-label="Reason">{b.reason || <span className="muted">—</span>}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ── Document Preview (folded disclosure) ── */}
        <details className="disclosure mt-16">
          <summary className="btn btn-ghost btn-sm d-iflex ai-c gap-8">
            <i className="ph ph-file-text" />Preview Goods Receipt Note (Print Document)
            <i className="ph ph-caret-down disc-caret" />
          </summary>
          <div className="mt-14">
            {slip}
            {reports}
          </div>
        </details>
      </div>

      {/* ── Printable Slip: visible only when printed ── */}
      <div className="print-only">
        {slip}
        {reports}
      </div>
    </RouteDialog>
  )
}
