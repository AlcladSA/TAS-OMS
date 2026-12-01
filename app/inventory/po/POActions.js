'use client'
import { useState } from 'react'
import Link from 'next/link'
import { can, money, qty } from '@/lib/tas'
import { approvePO, closePO, rejectPO, releasePO } from '../actions'
import { Combobox, Modal, ModalFoot } from '../../ui'

// Why a PO is closed before everything arrived: pick one, or Other to type it.
const CLOSE_REASONS = [
  'Supplier short-shipped, rest cancelled',
  'Received enough, rest not needed',
  "Supplier can't supply the rest",
  'Rest will come on a new PO',
  'Price or terms changed',
]

export function CloseReason({ id }) {
  const [pick, setPick] = useState(CLOSE_REASONS[0])
  const other = pick === 'other'
  return (
    <>
      <div className="fg">
        <label htmlFor={id}>Reason <span className="req">*</span></label>
        <Combobox id={id} value={pick} onChange={(v) => setPick(v || CLOSE_REASONS[0])} wide
          options={[...CLOSE_REASONS.map((r) => ({ value: r, label: r })), { value: 'other', label: 'Other', sub: 'Type the reason yourself' }]} />
      </div>
      {other
        ? <div className="fg mt-10"><label htmlFor={`${id}-other`}>Type the reason <span className="req">*</span></label>
            <textarea id={`${id}-other`} name="reason" rows={2} required autoFocus placeholder="Why the rest won't come…" /></div>
        : <input type="hidden" name="reason" value={pick} />}
    </>
  )
}

export default function POActions({ po, me, back, receiveHref, qcHref }) {
  const pendingQty = Number(po.pending_qty || 0)
  const isPending = po.status === 'PENDING'
  const isApproved = po.status === 'APPROVED'
  const onHold = po.status === 'ON_HOLD'

  const pendingQC = (po.grns || []).find((g) => g.status === 'QC_PENDING')

  const Hidden = (
    <>
      <input type="hidden" name="id" value={po.id} />
      <input type="hidden" name="back" value={back} />
    </>
  )

  return (
    <div className="row-acts">
      {/* 1. Pending Approval Actions */}
      {isPending && me?.role === 'admin' && (
        <>
          <Modal
            title={`Reject ${po.po_no}`}
            icon="ph-x-circle"
            label="Reject"
            btnIcon="ph-x-circle"
            ariaLabel={`Reject ${po.po_no}`}
            btnClass="btn btn-danger btn-sm ic-only"
            size="small"
          >
            <form action={rejectPO}>
              {Hidden}
              <div className="modal-body">
                <div className="fg">
                  <label htmlFor={`rej-${po.id}`}>Reason for rejection <span className="req">*</span></label>
                  <textarea id={`rej-${po.id}`} name="reason" rows={3} required autoFocus placeholder="e.g. price outdated, wrong quantity…" />
                </div>
              </div>
              <ModalFoot label="Reject PO" icon="ph-x-circle" cls="btn-danger" />
            </form>
          </Modal>

          <Modal
            title={`Approve ${po.po_no}`}
            icon="ph-seal-check"
            label="Approve"
            btnIcon="ph-check-circle"
            ariaLabel={`Approve ${po.po_no}`}
            btnClass="btn btn-success btn-sm ic-only"
            size="small"
          >
            <form action={approvePO}>
              {Hidden}
              <div className="modal-body">
                <p>Approve purchase order <b>{po.po_no}</b> for <b><bdi>{po.vendor_name}</bdi></b> worth <b>{po.currency || 'SAR'} {money(po.value)}</b>?</p>
                <p className="muted text-sm">Once approved, incoming goods can be received and checked into stock.</p>
              </div>
              <ModalFoot label="Approve PO" icon="ph-check-circle" cls="btn-success" />
            </form>
          </Modal>
        </>
      )}

      {/* 2. Approved actions: GRN */}
      {isApproved && pendingQty > 0 && (
        <Link
          prefetch={false}
          href={receiveHref}
          scroll={false}
          className="btn btn-primary btn-sm"
          title="GRN: receive the goods of this PO"
        >
          <i className="ph ph-truck" />
          <span>GRN</span>
        </Link>
      )}

      {/* 2a. On hold (a GRN was rejected at QC): release it to receive again, or close it below */}
      {onHold && can(me, 'manager') && (
        <Modal
          title={`Release ${po.po_no}`}
          icon="ph-play-circle"
          label="Release hold"
          ariaLabel={`Release the hold on ${po.po_no}`}
          btnIcon="ph-play-circle"
          btnClass="btn btn-warn btn-sm"
          size="small"
        >
          <form action={releasePO}>
            {Hidden}
            <div className="modal-body">
              <p><b>{po.po_no}</b> is on hold{po.reason ? <>: {po.reason}</> : ''}.</p>
              <p className="muted text-sm">Releasing it makes it Approved again, so the pending quantity (including what was rejected) can be received on a new GRN.</p>
              <div className="fg">
                <label htmlFor={`rel-${po.id}`}>Note</label>
                <input id={`rel-${po.id}`} name="reason" placeholder="e.g. vendor will replace the rejected material" />
              </div>
            </div>
            <ModalFoot label="Release hold" icon="ph-play-circle" cls="btn-success" />
          </form>
        </Modal>
      )}

      {/* 2b. Close: part received and the rest won't come (e.g. 2,000 kg ordered, 1,500 kg arrived) */}
      {(isApproved || onHold) && pendingQty > 0 && can(me, 'manager') && (
        <Modal
          title={`Close ${po.po_no}`}
          icon="ph-prohibit"
          label="Close"
          ariaLabel={`Close ${po.po_no}: stop waiting for the rest`}
          btnIcon="ph-prohibit"
          btnClass="btn btn-ghost btn-sm"
          size="small"
        >
          <form action={closePO}>
            {Hidden}
            <div className="modal-body">
              <p>Stop waiting for what hasn&apos;t arrived. What was received stays in stock; no more GRNs can be made on this PO.</p>
              <ul className="text-sm" style={{ paddingLeft: 18, margin: "6px 0 12px" }}>
                {(po.items || []).filter((i) => Number(i.pending_qty) > 0).map((i) => (
                  <li key={i.id}>
                    <b>{i.m?.name || i.m?.code}</b>: ordered {qty(i.qty)}, received {qty(i.received_qty)} → <b>{qty(i.pending_qty)} {i.m?.uom}</b> won&apos;t come
                  </li>
                ))}
              </ul>
              <CloseReason id={`close-${po.id}`} />
            </div>
            <ModalFoot label="Close PO" icon="ph-prohibit" cls="btn-danger" />
          </form>
        </Modal>
      )}

      {/* 3. Awaiting QC Check */}
      {pendingQC && qcHref && (
        <Link
          prefetch={false}
          href={qcHref}
          scroll={false}
          className="btn btn-warn btn-sm"
          title={`GRN ${pendingQC.grn_no} waiting for QC inspection`}
        >
          <i className="ph ph-seal-check" />
          <span>QC</span>
        </Link>
      )}

      {/* 4. Completely received & QC done */}
      {isApproved && pendingQty <= 0 && !pendingQC && (
        <span className="badge b-ok">
          <i className="ph ph-check" />
          <span>Received</span>
        </span>
      )}
    </div>
  )
}
