import { qty } from '@/lib/tas'
import { Modal, ModalFoot, RouteDialog } from '../ui'
import IssueRmPanel from './order/[id]/IssueRmPanel'
import { autoIssuePlan, startPlanAnyway } from './actions'

// Issue RM for one production order, over the Production orders list (?issue=<id>). Same panel as the order page;
// after issuing (or Start anyway) the list comes back and the order has moved on to Production entries.
export default function IssueRmDialog({ plan, lines, materials = [], stockMap = {}, rmBatches = [], left, closeHref }) {
  return (
    <RouteDialog icon="ph-arrows-left-right" title={`Issue RM · ${plan.plan_no}`} closeHref={closeHref}>
      <div className="tbl-top" style={{ padding: '0 0 12px' }}>
        <div>
          <span className="mat-name">{plan.f?.code}</span>
          <span className="mat-sub">{qty(left)} pcs to make on {plan.line?.name}. Only what this order is short of moves from the RM store.</span>
        </div>
        <Modal title={`Start ${plan.plan_no} without issuing`} icon="ph-play" label="Start anyway" btnIcon="ph-play" btnClass="btn btn-ghost btn-sm" size="small">
          <form action={startPlanAnyway}>
            <input type="hidden" name="id" value={plan.id} />
            <input type="hidden" name="back" value={closeHref} />
            <div className="modal-body">
              <div className="fg"><label htmlFor="start-why">Why does the line start without its raw material issued? <span className="req">*</span></label><input id="start-why" name="reason" required maxLength={200} placeholder="Coil arriving today, issued by hand…" /></div>
            </div>
            <ModalFoot label="Start production" icon="ph-play" />
          </form>
        </Modal>
      </div>
      <IssueRmPanel lines={lines} materials={materials} stockMap={stockMap} rmBatches={rmBatches} action={autoIssuePlan.bind(null, plan.id)} back={closeHref} />
    </RouteDialog>
  )
}
