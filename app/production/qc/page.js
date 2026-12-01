import Link from 'next/link'
import { db, requireRole } from '@/lib/server'
import { storeLabel } from '@/lib/inventory'
import { SHIFTS, prodMissing, prodTabCounts } from '@/lib/production'
import { day, qty } from '@/lib/tas'
import { ClickRow, DocView, LinkBusy, RouteDialog } from '../../ui'
import { isBad, shown } from '../../inventory/grn/qc'
import { qcProduction } from '../actions'
import ProdTabs from '../ProdTabs'
import QcCheckForm from './QcCheckForm'

export const metadata = { title: 'QC' }

// FG QC: only the lots (one product of one DPR) waiting to be checked, each with Check: a pop-up with that DPR's line
// inspection readings (FM/09, for reference), the FM/09 final tests and the decision (pass / B-grade / reject, with a
// reason). Pass goes into the plant's FG store, B-grade into the item + "-B", rejects to the Scrap Yard.
// ?plan=<id>: only that production order's lots. ?check=<production item id>: the check pop-up.
export default async function FgQc({ searchParams }) {
  const sp = await searchParams
  const planId = /^\d+$/.test(sp.plan || '') ? Number(sp.plan) : null
  const checkId = /^\d+$/.test(sp.check || '') ? Number(sp.check) : null
  const [, missing, { data: rawRows }, counts, { data: checks }] = await Promise.all([
    requireRole('plant'),
    prodMissing(),
    db().from('production_items').select('*, f:fg_items(id, code, color_name, thickness, width, length), p:productions!inner(id, dpr_no, prod_date, shift, plan_id, plan:production_plans(plan_no), line:stores(name, plant_code))')
      .is('qc_at', null).gt('good_qty', 0).order('production_id').order('id').limit(300),
    prodTabCounts(),
    db().from('qc_checks').select('*').in('form', ['FG_ONLINE', 'FG_FINAL']).order('code'),
  ])
  const all = rawRows || []
  const rows = planId ? all.filter((r) => r.p?.plan_id === planId) : all
  const planNo = planId && (all.find((r) => r.p?.plan_id === planId)?.p?.plan?.plan_no || `order #${planId}`)

  // The FM/09 readings of these DPRs (migrate-035): line readings per product, and each DPR's final tests.
  const { data: insp } = all.length ? await db().from('dpr_inspections').select('*').in('production_id', [...new Set(all.map((r) => r.production_id))]) : { data: [] }
  const online = (checks || []).filter((c) => c.form === 'FG_ONLINE')
  const finalChecks = (checks || []).filter((c) => c.form === 'FG_FINAL')
  const readingsOf = (r) => (insp || []).filter((i) => i.kind === 'ONLINE' && i.production_id === r.production_id && (!i.fg_item_id || i.fg_item_id === r.fg_item_id))
  const finalOf = (r) => (insp || []).find((i) => i.kind === 'FINAL' && i.production_id === r.production_id)
  const outOf = (r, readings) => readings.reduce((n, x) => n + online.filter((c) => isBad(c, r.f, x.results?.[c.code])).length, 0)

  const listHref = planId ? `/production/qc?plan=${planId}` : '/production/qc'
  const checkHref = (id) => `${listHref}${listHref.includes('?') ? '&' : '?'}check=${id}`
  const checking = checkId && all.find((r) => r.id === checkId)

  return (
    <>
      <ProdTabs tab="qc" missing={missing} counts={counts} />
      {planId && (
        <div className="banner info mb-16">
          <i className="ph ph-funnel" />
          <span>Showing only <b>{planNo}</b>: {rows.length ? `${rows.length} ${rows.length === 1 ? 'lot' : 'lots'} to check` : 'nothing left to check'}.</span>
          <Link prefetch={false} href="/production/qc" className="btn btn-ghost btn-sm" style={{ marginLeft: 'auto' }}>Show all</Link>
        </div>
      )}

      <div className="card">
        <div className="tbl-top">
          <div>
            <h2 className="tbl-ttl"><i className="ph ph-seal-check" />Waiting to be checked {rows.length > 0 && <span className="badge b-warn">{rows.length}</span>}</h2>
            <span className="muted text-sm">Each lot is one product of one shift&apos;s entry. Check runs the final tests and records pass, B-grade and reject.</span>
          </div>
        </div>
        <div className="tbl-wrap">
          {rows.length ? (
            <table className="tbl">
              <thead><tr><th>DPR</th><th>Product</th><th>Date · shift · line</th><th className="r">Good pcs</th><th>Line inspection</th><th>Final tests</th><th>Action</th></tr></thead>
              <tbody>
                {rows.map((r) => {
                  const readings = readingsOf(r)
                  const out = outOf(r, readings)
                  const fin = finalOf(r)
                  return (
                    <ClickRow key={r.id} href={checkHref(r.id)}>
                      <td className="nowrap"><Link prefetch={false} className="qno" href={`/production/dpr?view=${r.p.id}`}>{r.p.dpr_no}</Link>{r.p.plan?.plan_no && <span className="mat-sub">{r.p.plan.plan_no}</span>}</td>
                      <td data-label="Product"><span className="mat-name">{r.f?.code}</span>{r.f?.color_name && <span className="mat-sub">{r.f.color_name}</span>}</td>
                      <td data-label="Date · shift · line">{day(r.p.prod_date)} · {SHIFTS[r.p.shift]}<span className="mat-sub">{storeLabel(r.p.line)}</span></td>
                      <td className="num fw6" data-label="Good pcs">{qty(r.good_qty)}</td>
                      <td data-label="Line inspection">{readings.length
                        ? <span className={`badge ${out ? 'b-bad' : 'b-ok'}`}>{readings.length} {readings.length === 1 ? 'reading' : 'readings'}{out ? ` · ${out} out of spec` : ''}</span>
                        : <span className="muted text-sm">None</span>}
                        {(readings.length > 0 || fin) && <DocView href={`/production/qc/report?dpr=${r.p.id}`} icon="ph-seal-check" label="QC report" title={`${r.p.dpr_no} · Online / final inspection report`} />}</td>
                      <td data-label="Final tests">{fin ? <span className="badge b-ok">Done</span> : <span className="muted text-sm">Not yet</span>}</td>
                      <td data-label="Action"><Link prefetch={false} href={checkHref(r.id)} scroll={false} className="btn btn-sm btn-success"><LinkBusy /><i className="ph ph-seal-check" />Check</Link></td>
                    </ClickRow>
                  )
                })}
              </tbody>
            </table>
          ) : (
            <div className="empty"><i className="ph ph-seal-check" /><h3>Nothing waiting to be checked</h3><p>Lots appear here once a shift&apos;s output is entered in the On the line tab.</p></div>
          )}
        </div>
      </div>

      {checking && (() => {
        const readings = readingsOf(checking)
        const outCount = outOf(checking, readings)
        const fin = finalOf(checking)
        return (
          <RouteDialog icon="ph-seal-check" title={`QC · ${checking.p.dpr_no} · ${checking.f?.code}`} closeHref={listHref}>
            <div className="qc-lot-bar">
              <div className="qc-lot-meta">
                {checking.f?.color_name && <span className="fw6">{checking.f.color_name}</span>}
                {checking.p.plan?.plan_no && <span className="badge b-none">{checking.p.plan.plan_no}</span>}
                <span className="muted text-sm">
                  {day(checking.p.prod_date)} · {SHIFTS[checking.p.shift]} · {storeLabel(checking.p.line)}
                </span>
              </div>
              <div className="qc-lot-badges">
                <span className="badge b-info">{qty(checking.good_qty)} good pcs</span>
                {readings.length > 0 ? (
                  <span className={`badge ${outCount ? 'b-bad' : 'b-ok'}`}>
                    {readings.length} line {readings.length === 1 ? 'reading' : 'readings'}{outCount ? ` · ${outCount} out of spec` : ' · in spec'}
                  </span>
                ) : (
                  <span className="badge b-none">No line readings</span>
                )}
                {fin && <span className="badge b-ok">Final tests saved</span>}
              </div>
            </div>

            {/* The DPR's line inspection, for reference: out-of-spec readings in red. */}
            {readings.length > 0 ? (
              <div className="qc-box mb-14">
                <div className="dpr-sec-head">
                  <div className="dpr-sec-title-col">
                    <span className="tbl-ttl"><i className="ph ph-clipboard-text" />Line inspection <span className="badge b-none">FM/09</span></span>
                    <span className="muted text-sm">{readings.length} {readings.length === 1 ? 'reading' : 'readings'} on {checking.p.dpr_no}</span>
                  </div>
                  <div className="dpr-sec-pills">
                    <span className={`badge ${outCount ? 'b-bad' : 'b-ok'}`}>{outCount ? `${outCount} out of spec` : 'All in spec'}</span>
                    <Link prefetch={false} href={`/production/dpr?view=${checking.p.id}`} className="btn btn-ghost btn-sm">Open DPR</Link>
                  </div>
                </div>
                <div className="tbl-wrap" style={{ border: 0, borderRadius: '0 0 var(--r-ctl) var(--r-ctl)' }}>
                  <table className="tbl tbl-sm qc-tbl">
                    <thead><tr><th>Testing property</th>{readings.map((x) => <th key={x.id} className="r">{x.reading_time}</th>)}</tr></thead>
                    <tbody>
                      {online.filter((c) => readings.some((x) => x.results?.[c.code] != null && x.results[c.code] !== '')).map((c) => (
                        <tr key={c.code}>
                          <td>{c.name}{c.unit ? <span className="muted"> ({c.unit})</span> : ''}</td>
                          {readings.map((x) => {
                            const v = x.results?.[c.code]
                            return <td key={x.id} className={`r${isBad(c, checking.f, v) ? ' red fw6' : ''}`}>{v == null || v === '' ? <span className="muted">—</span> : shown(c, v)}</td>
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="dpr-empty-strip qc-insp-empty mb-14">
                <span className="muted text-sm"><i className="ph ph-clipboard-text" /> <b>Line inspection (FM/09):</b> No readings recorded on {checking.p.dpr_no}.</span>
                <Link prefetch={false} href={`/production/dpr?view=${checking.p.id}`} className="btn btn-ghost btn-sm">Open DPR</Link>
              </div>
            )}

            <QcCheckForm action={qcProduction} row={checking} product={checking.f} checks={finalChecks} final={finalOf(checking)} back={listHref} />
          </RouteDialog>
        )
      })()}
    </>
  )
}
