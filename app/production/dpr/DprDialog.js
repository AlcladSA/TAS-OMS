import Link from 'next/link'
import { storeLabel } from '@/lib/inventory'
import { SHIFTS } from '@/lib/production'
import { day, dmy, money, qty } from '@/lib/tas'
import { PrintButton, RouteDialog } from '../../ui'
import Slip from '../../inventory/Slip'
import { SCRAP_TYPES } from '@/lib/bom'
import { Fm09Card, Fm09Print } from './Fm09'

// "1500 × 850 mm" for a rejected row cut to another size, else ''.
const rejSize = (i) => (i.reject_width || i.reject_length ? `${qty(i.reject_width)} × ${qty(i.reject_length)} mm` : '')

// insp: the FM/09 online / final inspection (migrate-035), null before it runs.
export default function DprDialog({ dpr, used, wastage = [], s, closeHref, insp = null }) {
  if (!dpr) return null
  dpr.items?.sort((a, b) => a.id - b.id)
  const open = dpr.items?.filter((i) => !i.qc_at && i.good_qty > 0).length

  const totalGoodPcs = dpr.items.reduce((n, i) => n + Number(i.good_qty || 0), 0)
  const totalGoodM2 = dpr.items.reduce((n, i) => n + (i.good_qty || 0) * (i.f?.m2_per_pc || 0), 0)
  const totalRejected = dpr.items.reduce((n, i) => n + Number(i.rejected_qty || 0), 0)
  const scrapKg = wastage.reduce((n, w) => n + Number(w.actual_kg || 0), 0)
  const scrapExpected = wastage.reduce((n, w) => n + Number(w.expected_kg || 0), 0)

  const footer = (
    <>
      
      {open > 0 && (
        // Pieces are checked on FG QC only; this just takes you there (filtered to its production order).
        <Link prefetch={false} href={dpr.plan ? `/production/qc?plan=${dpr.plan.id}` : '/production/qc'} className="btn btn-success">
          <i className="ph ph-seal-check" />Check on QC
        </Link>
      )}
      {dpr.plan && (
        <Link prefetch={false} href={`/production/order/${dpr.plan.id}`} className="btn btn-ghost">
          <i className="ph ph-calendar-check" />View {dpr.plan.plan_no}
        </Link>
      )}
    </>
  )

  return (
    <RouteDialog
      print={dpr.dpr_no}
      key={dpr.id}
      icon="ph-factory"
      title={
        <>
          DPR {dpr.dpr_no}{' '}
          <span className={`badge ${open ? 'b-warn' : 'b-ok'}`}>
            {open ? `${open} waiting check` : 'Checked'}
          </span>
        </>
      }
      footer={footer}
      closeHref={closeHref}
    >
      <div className="no-print">
        {/* ── Metadata / Summary Section ── */}
        <div className="card mb-16">
          <div className="tbl-top">
            <h2 className="tbl-ttl"><i className="ph ph-info" />Shift Details</h2>
          </div>
          <div className="fgrid-4" style={{ padding: '0 16px 16px' }}>
            <div>
              <span className="muted text-xs">Production Date</span>
              <div className="fw6">{day(dpr.prod_date)}</div>
            </div>
            <div>
              <span className="muted text-xs">Shift</span>
              <div className="fw6">{SHIFTS[dpr.shift]}</div>
            </div>
            <div>
              <span className="muted text-xs">Line</span>
              <div className="fw6">{storeLabel(dpr.line)}</div>
            </div>
            <div>
              <span className="muted text-xs">Operator / Entered By</span>
              <div className="fw6">{dpr.operator || '—'} {dpr.by_name ? `(${dpr.by_name})` : ''}</div>
            </div>
          </div>
          {dpr.notes && (
            <div style={{ padding: '0 16px 14px', borderTop: '1px solid var(--border)' }}>
              <span className="muted text-xs d-block mt-10">Notes</span>
              <span className="text-sm">{dpr.notes}</span>
            </div>
          )}
        </div>

        {/* ── Table: Pieces Produced ── */}
        <div className="card">
          <div className="tbl-top">
            <h2 className="tbl-ttl">
              <i className="ph ph-stack" />Pieces Produced <span className="badge b-none">{dpr.items?.length ?? 0}</span>
            </h2>
          </div>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Item (product + size)</th>
                  <th className="r">Good pcs</th>
                  <th className="r">Good M2</th>
                  <th className="r">Rejected</th>
                  <th>Reject reason</th>
                  <th>QC Status</th>
                </tr>
              </thead>
              <tbody>
                {dpr.items.map((i) => {
                  const isChecked = Boolean(i.qc_at)
                  return (
                    <tr key={i.id}>
                      <td data-label="Item">
                        <span className="mat-name">{i.f?.code}</span>
                        {i.f?.color_name && <span className="mat-sub">{i.f.color_name}</span>}
                        {rejSize(i) && <span className="badge b-warn text-xs mt-2"><i className="ph ph-scissors" />Rejected, cut to {rejSize(i)}</span>}
                      </td>
                      <td className="num fw6" data-label="Good pcs">{qty(i.good_qty)}</td>
                      <td className="num" data-label="Good M2">{money(i.good_qty * (i.f?.m2_per_pc || 0))}</td>
                      <td className={`num${i.rejected_qty ? ' red fw6' : ''}`} data-label="Rejected">
                        {i.rejected_qty ? qty(i.rejected_qty) : <span className="muted">0</span>}
                      </td>
                      <td data-label="Reject reason">
                        {i.reject_reason || <span className="muted">—</span>}
                      </td>
                      <td data-label="QC Status">
                        {isChecked ? (
                          <span className="badge b-ok">{qty(i.qc_pass)} Pass</span>
                        ) : i.good_qty > 0 ? (
                          <span className="badge b-warn">QC pending</span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr>
                  <th className="fw7">Total</th>
                  <th className="num fw7">{qty(totalGoodPcs)}</th>
                  <th className="num fw7">{money(totalGoodM2)}</th>
                  <th className="num fw7 red">{totalRejected ? qty(totalRejected) : 0}</th>
                  <th colSpan={2}></th>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        {/* ── Table: Raw Material Consumed (System vs Actual) ── */}
        {(dpr.consumptions?.length > 0 || used?.length > 0) && (
          <div className="card mt-16">
            <div className="tbl-top">
              <h2 className="tbl-ttl">
                <i className="ph ph-package" />Material Consumption (System BOM vs Actual Confirmed){' '}
                <span className="badge b-none">{dpr.consumptions?.length || used?.length || 0}</span>
              </h2>
            </div>
            <div className="tbl-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Material</th>
                    <th>Layer</th>
                    <th className="r">System (BOM)</th>
                    <th className="r">Actual Used</th>
                    <th className="r">Difference</th>
                    <th>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {dpr.consumptions?.length > 0 ? (
                    dpr.consumptions.map((c) => {
                      const isOver = Math.abs(Number(c.diff_pct || 0)) > 5.0
                      const diffSign = Number(c.diff_qty) > 0 ? '+' : ''
                      return (
                        <tr key={c.id} style={isOver ? { background: 'color-mix(in srgb, var(--bad-bg) 50%, transparent)' } : undefined}>
                          <td data-label="Material">
                            <span className="mat-name">{c.m?.name || c.material_id}</span>
                            {c.m?.code && <span className="mat-sub">{c.m.code}</span>}
                            {(() => {
                              // The batches it came from (migrate-032 / 034): the DPR's stock use of this material.
                              const bs = (used || []).filter((u) => u.material_id === c.material_id && u.batch_no)
                              return bs.length > 0 && <span className="mat-sub">Batch: {bs.map((u) => `${u.batch_no === 'OPENING' ? 'Opening' : u.batch_no} ${qty(-u.qty)}`).join(' · ')}</span>
                            })()}
                            {c.sm?.code && c.sm.code !== c.m?.code && (
                              <span className="muted text-xs d-block">Suggested: {c.sm.code}</span>
                            )}
                          </td>
                          <td data-label="Layer">
                            <span className="badge b-none text-xs">{c.layer_type.replace('_', ' ')}</span>
                          </td>
                          <td className="num" data-label="System (BOM)">
                            <span className="fw6">{qty(c.system_qty)}</span> <span className="muted text-xs">{c.uom}</span>
                          </td>
                          <td className="num fw6" data-label="Actual Used">
                            {qty(c.actual_qty)} <span className="muted text-xs">{c.uom}</span>
                          </td>
                          <td className="num" data-label="Difference">
                            <span className={`badge ${isOver ? 'b-bad' : Math.abs(Number(c.diff_pct || 0)) > 0.05 ? 'b-warn' : 'b-none'}`} style={{ fontWeight: 600 }}>
                              {diffSign}{Number(c.diff_pct || 0).toFixed(1)}%
                            </span>
                            <div className="muted text-xs mt-2">
                              {diffSign}{qty(c.diff_qty)} {c.uom}
                            </div>
                          </td>
                          <td data-label="Reason">
                            {c.reason ? (
                              <span style={isOver ? { color: 'var(--red)', fontWeight: 500 } : undefined}>
                                {c.reason}
                              </span>
                            ) : (
                              <span className="muted">—</span>
                            )}
                          </td>
                        </tr>
                      )
                    })
                  ) : (
                    used.map((u, idx) => (
                      <tr key={idx}>
                        <td data-label="Material">
                          <span className="mat-name">{u.m?.name}</span>
                          <span className="mat-sub">{u.m?.code}</span>
                        </td>
                        <td data-label="Layer">—</td>
                        <td className="num" data-label="System (BOM)">—</td>
                        <td className="num fw6" data-label="Actual Used">
                          {qty(Math.abs(u.qty))} <span className="muted text-xs">{u.m?.uom}</span>
                        </td>
                        <td className="num" data-label="Difference">—</td>
                        <td data-label="Reason"><span className="muted">—</span></td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ── Table: Wastage / scrap generated (output to the Scrap store, not extra RM use) ── */}
        {wastage.length > 0 && (
          <div className="card mt-16">
            <div className="tbl-top">
              <h2 className="tbl-ttl">
                <i className="ph ph-recycle" />Wastage / Scrap Generated <span className="badge b-none">{qty(scrapKg)} kg</span>
              </h2>
              <span className="muted text-sm">Weighed off the line and put into the plant&apos;s Scrap store</span>
            </div>
            <div className="tbl-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Scrap type</th>
                    <th>Scrap material</th>
                    <th className="r">Expected (BOM)</th>
                    <th className="r">Actual weighed</th>
                    <th className="r">Difference</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {wastage.map((w) => {
                    const diff = Number(w.actual_kg) - Number(w.expected_kg)
                    return (
                      <tr key={w.id}>
                        <td className="fw6" data-label="Scrap type">{SCRAP_TYPES[w.scrap_type]?.label || w.scrap_type}</td>
                        <td data-label="Scrap material">
                          <span className="mat-name">{w.m?.name}</span>
                          {w.m?.code && <span className="mat-sub">{w.m.code}</span>}
                        </td>
                        <td className="num" data-label="Expected (BOM)">{Number(w.expected_kg) > 0 ? <>{qty(w.expected_kg)} <span className="muted text-xs">KG</span></> : <span className="muted">—</span>}</td>
                        <td className="num fw6" data-label="Actual weighed">{qty(w.actual_kg)} <span className="muted text-xs">KG</span></td>
                        <td className="num" data-label="Difference">
                          {Number(w.expected_kg) > 0 ? `${diff > 0 ? '+' : ''}${qty(Math.round(diff * 10) / 10)} KG` : <span className="muted">—</span>}
                        </td>
                        <td data-label="Note">{w.note || <span className="muted">—</span>}</td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <th colSpan={2} className="fw7">Total</th>
                    <th className="num fw7">{scrapExpected ? `${qty(Math.round(scrapExpected * 10) / 10)} KG` : '—'}</th>
                    <th className="num fw7">{qty(Math.round(scrapKg * 10) / 10)} KG</th>
                    <th colSpan={2}></th>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )}

        {/* ── FM/09 online / final inspection ── */}
        <Fm09Card dpr={dpr} used={used} insp={insp} />
      </div>

      {/* Printable Slip: visible only when printed */}
      <div className="print-only">
        <Slip
          s={s}
          fno="F.NO:-TAS/PRD/02"
          title="DAILY PRODUCTION REPORT"
          meta={[
            ['DATE', dmy(dpr.prod_date)],
            ['DPR NO.', dpr.dpr_no],
            ['SHIFT', SHIFTS[dpr.shift]],
            ['LINE', storeLabel(dpr.line)],
          ]}
          party={[
            ['OPERATOR', [dpr.operator, `Entered by ${dpr.by_name}`]],
            ['RM USED', (used || []).map((u) => `${u.m?.name} (${u.m?.code}): ${qty(-u.qty)} ${u.m?.uom}`)],
            ...(wastage.length ? [['SCRAP OUT', wastage.map((w) => `${SCRAP_TYPES[w.scrap_type]?.label || w.scrap_type}: ${qty(w.actual_kg)} KG${Number(w.expected_kg) > 0 ? ` (BOM ${qty(w.expected_kg)})` : ''}`)]] : []),
          ]}
          heads={['ITEM (PRODUCT + SIZE)', 'GOOD PCS', 'GOOD M2', 'REJECTED', 'QC PASS / B / REJ']}
          rows={dpr.items.map((i) => [
            `${i.f?.code}${rejSize(i) ? ` [cut to ${rejSize(i)}]` : ''}${i.reject_reason ? ` (rejected: ${i.reject_reason})` : ''}`,
            qty(i.good_qty),
            money(i.good_qty * (i.f?.m2_per_pc || 0)),
            qty(i.rejected_qty),
            i.qc_at ? `${qty(i.qc_pass)} / ${qty(i.qc_b)} / ${qty(i.qc_reject)}` : (i.good_qty > 0 ? 'QC pending' : '—'),
          ])}
          foot={[
            'TOTAL',
            qty(totalGoodPcs),
            money(totalGoodM2),
            qty(totalRejected),
            '',
          ]}
          notes={dpr.notes}
          signs={['Shift Incharge', 'Production Manager']}
        />
        <Fm09Print dpr={dpr} used={used} insp={insp} s={s} />
      </div>
    </RouteDialog>
  )
}
