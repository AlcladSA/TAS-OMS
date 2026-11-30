import Link from 'next/link'
import { db, requireRole } from '@/lib/server'
import { invMasters, storeLabel } from '@/lib/inventory'
import { SHIFTS, STEPS, prodOrder } from '@/lib/production'
import { listCoreSettings } from '@/lib/bom-server'
import { can, day, money, qty, splitName } from '@/lib/tas'
import { Modal, ModalFoot } from '../../../ui'
import ProdTabs from '../../ProdTabs'
import IssueRmPanel from './IssueRmPanel'
import { issueLinesFor, issueMaterialsOf, rmStockMapFor } from '../../issueLines'
import { autoIssuePlan, cancelPlan, closePlanShort, startPlanAnyway } from '../../actions'

export async function generateMetadata({ params }) {
  const { data } = await db().from('production_plans').select('plan_no').eq('id', (await params).id).maybeSingle()
  return { title: { absolute: data?.plan_no || 'Production order' } }
}

// One production order (one product): everything about it on one page. Tracker, its lines per customer order, the
// step it is on (Issue RM here; output on Production entries; checking on FG QC), and its history.
export default async function ProductionOrder({ params }) {
  const { id } = await params
  const [me, loaded, { materials }, { settings: coreSettings }] = await Promise.all([
    requireRole('plant'), prodOrder(id), invMasters(), listCoreSettings(),
  ])
  if (!loaded) {
    return <div className="empty"><i className="ph ph-file-dashed" /><h3>This production order doesn&apos;t exist</h3><Link prefetch={false} href="/production" className="btn btn-primary btn-sm">Back to Production</Link></div>
  }
  const { plan } = loaded
  const back = `/production/order/${plan.id}`
  const open = plan.status === 'OPEN'
  const planned = plan.items.reduce((n, i) => n + Number(i.qty), 0)
  const made = plan.items.reduce((n, i) => n + Number(i.produced_qty), 0)
  const left = Math.max(0, planned - made)
  const entries = plan.dprs.flatMap((d) => (d.items || []).map((x) => ({ ...x, d })))
  const waitingQc = entries.filter((x) => !x.qc_at && Number(x.good_qty) > 0)
  const checked = entries.filter((x) => x.qc_at)
  const passed = checked.reduce((n, x) => n + Number(x.qc_pass || 0), 0)
  const canIssue = can(me, 'manager')

  // Issue RM: BOM for what is still to make, against this order's own material, free line stock and the RM store.
  const issueLines = open ? issueLinesFor(loaded, left, coreSettings, materials) : []
  const issueMaterials = open ? issueMaterialsOf(materials) : []
  const issueStockMap = open ? rmStockMapFor(loaded) : {}
  const issueBatches = open ? (loaded.rmBatches || []) : []

  const steps = [
    { label: 'Created', icon: 'ph-calendar-plus', done: true, time: day(plan.plan_date) },
    { label: 'RM issued', icon: 'ph-arrows-left-right', done: !!plan.released_at, active: open && !plan.released_at, time: plan.release_note ? 'With pending RM' : plan.released_at ? day(plan.released_at.slice(0, 10)) : null },
    { label: 'Made', icon: 'ph-factory', done: made >= planned || plan.status !== 'OPEN', active: open && !!plan.released_at && made < planned, time: `${qty(made)} / ${qty(planned)}` },
    { label: 'QC', icon: 'ph-seal-check', done: made > 0 && !waitingQc.length && (made >= planned || plan.status !== 'OPEN'), active: waitingQc.length > 0, time: checked.length ? `${qty(passed)} passed` : null },
    { label: STEPS[plan.step]?.[0] === 'Closed short' ? 'Closed short' : plan.status === 'CANCELLED' ? 'Cancelled' : 'Done', icon: 'ph-check-circle', done: ['DONE', 'CLOSED', 'CANCELLED'].includes(plan.step) },
  ]

  return (
    <>
      <ProdTabs tab="" />

      {/* Header: what, where, when, and the actions on the order as a whole */}
      <div className="card mb-16">
        <div className="tbl-top po-top">
          <div className="po-id">
            <h1 className="tbl-ttl" style={{ fontSize: '1.125rem' }}>
              <Link prefetch={false} href="/production" className="btn-link" aria-label="Back to Production"><i className="ph ph-arrow-left" /></Link>
              {plan.plan_no} <span className={`badge ${STEPS[plan.step][1]}`}>{STEPS[plan.step][0]}</span>
            </h1>
            <span className="mat-name">{plan.f?.code}</span>
            <span className="muted text-sm">{[plan.f?.color_name, `${money(plan.f?.m2_per_pc)} M2 / pc`].filter(Boolean).join(' · ')} · {storeLabel(plan.line)} · {SHIFTS[plan.shift]} shift · {day(plan.plan_date)}</span>
            {plan.release_note && <span className="badge b-warn mt-4" title={plan.release_note}>{plan.release_note}</span>}
            {plan.close_reason && <span className="muted text-sm mt-4">{plan.status === 'CANCELLED' ? 'Cancelled' : 'Closed short'}: {plan.close_reason}</span>}
          </div>
          <div className="row-acts">
            <a href={`/production/print?id=${plan.id}`} target="_blank" rel="noopener" className="btn btn-ghost btn-sm ic-only" title="Print" aria-label="Print"><i className="ph ph-printer" /><span>Print</span></a>
            {open && plan.released_at && (
              <Modal title={`Close ${plan.plan_no} short`} icon="ph-stop-circle" label="Close short" btnIcon="ph-stop-circle" btnClass="btn btn-ghost btn-sm" size="small">
                <form action={closePlanShort}>
                  <input type="hidden" name="id" value={plan.id} />
                  <div className="modal-body">
                    <p>{qty(made)} of {qty(planned)} pcs are made. The other {qty(left)} won&apos;t be made on this order; what was made still goes through QC.</p>
                    <div className="fg"><label htmlFor="close-why">Reason <span className="req">*</span></label><input id="close-why" name="reason" required maxLength={200} placeholder="Coil finished, order changed…" /></div>
                  </div>
                  <ModalFoot label="Close short" icon="ph-stop-circle" cls="btn-danger" />
                </form>
              </Modal>
            )}
            {open && !plan.dprs.length && can(me, 'manager') && (
              <Modal title={`Cancel ${plan.plan_no}`} icon="ph-prohibit" label="Cancel order" btnIcon="ph-prohibit" btnClass="btn btn-ghost btn-sm" size="small">
                <form action={cancelPlan}>
                  <input type="hidden" name="id" value={plan.id} />
                  <div className="modal-body">
                    <p>Nothing was made on it yet. It stays listed as Cancelled and its pieces go back to &ldquo;What orders still need&rdquo;.{plan.issues.length > 0 && ' Raw material already issued stays on the line.'}</p>
                    <div className="fg"><label htmlFor="cancel-why">Reason <span className="req">*</span></label><input id="cancel-why" name="reason" required maxLength={200} placeholder="Customer changed the order…" /></div>
                  </div>
                  <ModalFoot label="Cancel order" icon="ph-prohibit" cls="btn-danger" />
                </form>
              </Modal>
            )}
          </div>
        </div>
        <div className="status-tracker" style={{ padding: '4px 16px 16px' }}>
          {steps.map((st) => (
            <div key={st.label} className={`status-step${st.done ? ' completed' : st.active ? ' active' : ''}`}>
              <div className="step-dot"><i className={`ph ${st.done ? 'ph-check' : st.icon}`} /></div>
              <div className="step-lbl"><span className="lbl-long">{st.label}</span><span className="lbl-short" aria-hidden="true">{st.label}</span></div>
              <div className="step-time">{st.time || (st.done ? '' : '—')}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Lines: one per customer order (and stock) */}
      <div className="card mb-16">
        <div className="tbl-top"><h2 className="tbl-ttl"><i className="ph ph-list-checks" />Lines <span className="badge b-none">{plan.items.length}</span></h2></div>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr><th>Customer order</th><th className="r">Planned</th><th className="r">Made</th><th className="r">Left</th><th>Remark</th></tr></thead>
            <tbody>
              {plan.items.map((i) => (
                <tr key={i.id}>
                  <td data-label="Customer order">{i.o ? <><b>{i.o.quote_no}</b><span className="mat-sub">{splitName(i.o.customer_name).en}</span></> : <span className="fw6">For stock</span>}</td>
                  <td className="num" data-label="Planned">{qty(i.qty)}</td>
                  <td className="num fw6" data-label="Made">{qty(i.produced_qty)}</td>
                  <td className="num" data-label="Left">{i.produced_qty >= i.qty ? <span className="badge b-ok"><i className="ph ph-check" />Done</span> : qty(i.qty - i.produced_qty)}</td>
                  <td data-label="Remark">{i.remark || <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Step: Issue RM (until the order is on the line; afterwards "Issue more" while pieces are left) */}
      {open && left > 0 && canIssue && (
        plan.released_at ? (
          <details className="card mb-16 disclosure">
            <summary className="tbl-top" style={{ cursor: 'pointer' }}><h2 className="tbl-ttl"><i className="ph ph-arrows-left-right" />Issue more raw material</h2><span className="muted text-sm">For the {qty(left)} pcs still to make</span></summary>
            <div style={{ padding: '0 16px 16px' }}><IssueRmPanel lines={issueLines} materials={issueMaterials} stockMap={issueStockMap} rmBatches={issueBatches} action={autoIssuePlan.bind(null, plan.id)} /></div>
          </details>
        ) : (
          <div className="card mb-16" id="step-rm" style={{ scrollMarginTop: 80 }}>
            <div className="tbl-top">
              <div>
                <h2 className="tbl-ttl"><i className="ph ph-arrows-left-right" />Step: issue raw material to {plan.line?.name}</h2>
                <span className="muted text-sm">Only what this order is short of moves from the RM store. Material issued for other orders on the line isn&apos;t counted.</span>
              </div>
              <Modal title={`Start ${plan.plan_no} without issuing`} icon="ph-play" label="Start anyway" btnIcon="ph-play" btnClass="btn btn-ghost btn-sm" size="small">
                <form action={startPlanAnyway}>
                  <input type="hidden" name="id" value={plan.id} />
                  <div className="modal-body">
                    <div className="fg"><label htmlFor="start-why">Why does the line start without its raw material issued? <span className="req">*</span></label><input id="start-why" name="reason" required maxLength={200} placeholder="Coil arriving today, issued by hand…" /></div>
                  </div>
                  <ModalFoot label="Start production" icon="ph-play" />
                </form>
              </Modal>
            </div>
            <div style={{ padding: '0 16px 16px' }}><IssueRmPanel lines={issueLines} materials={issueMaterials} stockMap={issueStockMap} rmBatches={issueBatches} action={autoIssuePlan.bind(null, plan.id)} /></div>
          </div>
        )
      )}
      {open && !plan.released_at && !canIssue && (
        <div className="banner info mb-16" id="step-rm" style={{ scrollMarginTop: 80 }}><i className="ph ph-hourglass" /><span>Waiting for the store to issue the raw material.</span></div>
      )}

      {/* Step: output. Entered on Production entries (one DPR per shift), not here. */}
      {open && plan.released_at && left > 0 && (
        <div className="card mb-16" id="step-line" style={{ scrollMarginTop: 80 }}>
          <div className="tbl-top">
            <div>
              <h2 className="tbl-ttl"><i className="ph ph-factory" />Step: output · {qty(left)} pcs still to make</h2>
              <span className="muted text-sm">Each shift&apos;s output is entered on Production entries.</span>
            </div>
          </div>
        </div>
      )}

      {/* Step: QC for the pieces made and not checked yet */}
      {waitingQc.length > 0 && (
        // Pieces are checked on FG QC only (pass / B-grade / reject moves them into stock); here, how many wait.
        <div className="card mb-16" id="step-qc" style={{ scrollMarginTop: 80 }}>
          <div className="tbl-top">
            <div>
              <h2 className="tbl-ttl"><i className="ph ph-seal-check" />Step: QC · {qty(waitingQc.reduce((n, x) => n + Number(x.good_qty || 0), 0))} pcs waiting</h2>
              <span className="muted text-sm">From {[...new Set(waitingQc.map((x) => x.d?.dpr_no).filter(Boolean))].join(', ')}. Pass, B-grade or reject them on FG QC.</span>
            </div>
          </div>
        </div>
      )}

      {/* History */}
      {(plan.issues.length > 0 || plan.dprs.length > 0) && (
        <div className="card">
          <div className="tbl-top"><h2 className="tbl-ttl"><i className="ph ph-clock-counter-clockwise" />History</h2></div>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>Date</th><th>What</th><th>Details</th></tr></thead>
              <tbody>
                {plan.issues.map((t) => (
                  <tr key={`i${t.id}`}>
                    <td className="nowrap" data-label="Date">{day(t.doc_date)}</td>
                    <td data-label="What"><Link prefetch={false} className="qno" href={`/inventory/issue/${t.id}`}>{t.doc_no}</Link><span className="mat-sub">Raw material issued</span></td>
                    <td className="text-sm" data-label="Details">{(t.items || []).map((x) => `${x.m?.name} ${qty(x.qty)} ${x.m?.uom}`).join(' · ')}</td>
                  </tr>
                ))}
                {plan.dprs.map((d) => {
                  const g = (d.items || []).reduce((n, x) => n + Number(x.good_qty), 0)
                  const r = (d.items || []).reduce((n, x) => n + Number(x.rejected_qty), 0)
                  const qc = (d.items || []).filter((x) => x.qc_at)
                  return (
                    <tr key={`d${d.id}`}>
                      <td className="nowrap" data-label="Date">{day(d.prod_date)} · {SHIFTS[d.shift]}</td>
                      <td data-label="What"><Link prefetch={false} className="qno" href={`/production/dpr?view=${d.id}`}>{d.dpr_no}</Link><span className="mat-sub">Production entry{d.by_name ? ` · ${d.by_name}` : ''}</span></td>
                      <td className="text-sm" data-label="Details">
                        {qty(g)} good, {qty(r)} rejected
                        {qc.length > 0 && ` · QC: ${qty(qc.reduce((n, x) => n + Number(x.qc_pass || 0), 0))} pass, ${qty(qc.reduce((n, x) => n + Number(x.qc_b || 0), 0))} B-grade, ${qty(qc.reduce((n, x) => n + Number(x.qc_reject || 0), 0))} reject`}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  )
}
