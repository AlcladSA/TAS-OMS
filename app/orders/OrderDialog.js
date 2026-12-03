import Link from 'next/link'
import { DISPATCH, PAY_BADGE, PRODUCTION, STATUS, prodLabel, actionData, balanceOf, can, day, dispatchOpen, int, invoiceTotal, money, payState, plural, readyOf, totals, vatPct, describe } from '@/lib/tas'
import { cancelOrder, deleteOrder, deletePayment, saveProduction, shortClose } from './actions'
import { CustName, LinkBusy, Modal, ModalFoot, PlantStatus, RouteDialog, DocView, TypeToConfirm } from '../ui'
import OrderActions, { PaymentAction, PiAction, TaxAction } from './OrderActions'
import MarkReadyModal from '../plant/MarkReadyModal'
import { stockCell } from './stockCell'

// Order profile shown as a large dialog over the orders list (FMS viewOrderDetails).
// Sections run in the order people work: next step, items and dispatch, DO batches, then the reference
// details and timeline folded closed.

const PLANT_BADGE = { Pending: 'b-warn', 'Under Production': 'b-info', 'Ready for Dispatch': 'b-info', 'Coil N/A': 'b-bad' }
const cap = (s) => s[0] + s.slice(1).toLowerCase()
const stamp = (t) => t && new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Riyadh', dateStyle: 'medium', timeStyle: 'short' })
// Empty values are left out instead of showing a row of dashes.
const Dr = ({ k, v, span }) => (v ? <div className={`dr${span ? ` ${span}` : ''}`}><span className="dk">{k}</span><span className="dv">{v}</span></div> : null)
const Badge = ({ s }) => <span className={`badge ${DISPATCH[s]?.[1] || 'b-none'}`}>{DISPATCH[s]?.[0] || s}</span>

// DO batch progress: PI and tax invoice are per DO, so an order is only done when every batch is.
export function progress(o) {
  const batches = o.batches || []
  const hasDO = batches.length > 0 || !!o.do_date
  const piDone = batches.length ? batches.filter((b) => b.pi_no).length : o.pi_date ? 1 : 0
  const taxDone = batches.length ? batches.filter((b) => b.tax_invoice_path).length : o.tax_invoice_path ? 1 : 0
  const of = batches.length || (hasDO ? 1 : 0)
  return {
    batches, hasDO, of, piDone, taxDone,
    piPending: batches.length ? batches.filter((b) => b.do_date && !b.pi_no) : hasDO && !o.pi_date ? [{}] : [],
    taxPending: batches.length ? batches.filter((b) => b.pi_no && !b.tax_invoice_path) : o.pi_date && !o.tax_invoice_path ? [{}] : [],
    // PIs not paid in full (b.paid is null until migrate-023 runs: then nothing counts as due).
    payPending: batches.filter((b) => b.pi_no && b.paid != null && payState(invoiceTotal(b, o), b.paid).state !== 'PAID'),
  }
}

// The 4 stages people know (quote, make, ship, bill) plus Done. PI and tax invoice together are "Invoiced".
function Tracker({ o, lastDispatch }) {
  const approved = o.status === 'APPROVED'
  const closed = o.status === 'REJECTED' || o.status === 'CANCELLED'
  const ds = o.dispatch_status
  const p = progress(o)
  const items = o.items || []
  const shipped = ds === 'DISPATCHED' || ds === 'SHORT_CLOSED'
  // Ready: every piece still to ship is marked ready (or already shipped).
  const allReady = shipped || (items.length > 0 && items.every((it) => readyOf(it) >= balanceOf(it)))
  const someReady = items.some((it) => readyOf(it) > 0 || Number(it.dispatched_qty) > 0)
  const invoiced = p.hasDO && p.taxDone === p.of
  const billOpen = p.piPending.length + p.taxPending.length > 0
  const paid = invoiced && !billOpen && !p.payPending.length
  const done = shipped && paid

  const steps = [
    { label: 'Quotation', short: 'Quote', icon: 'ph-file-text', done: true, time: day(o.quote_date) },
    {
      label: closed ? cap(o.status) : 'Approved', short: closed ? cap(o.status) : 'Approved', icon: closed ? 'ph-x' : 'ph-seal-check',
      done: approved, rejected: closed, active: o.status === 'PENDING', time: day(o.action_at),
    },
    { label: 'Ready', short: 'Ready', icon: 'ph-check-square-offset', done: approved && allReady, active: approved && !allReady, time: approved && !allReady && someReady ? 'Partial' : null },
    {
      label: ds === 'SHORT_CLOSED' ? 'Short Closed' : 'Shipped', short: ds === 'SHORT_CLOSED' ? 'Closed' : 'Shipped', icon: 'ph-truck',
      done: shipped, active: approved && !shipped && items.some((it) => readyOf(it) > 0 && balanceOf(it) > 0),
      time: ds === 'PARTIAL' ? 'Partial' : day(lastDispatch),
    },
    { label: 'Invoiced', short: 'Invoiced', icon: 'ph-receipt', done: invoiced && !billOpen, active: approved && billOpen, time: p.of > 1 && p.taxDone < p.of ? `${p.taxDone} of ${p.of}` : null },
    { label: 'Paid', short: 'Paid', icon: 'ph-money', done: paid, active: approved && invoiced && !billOpen && !paid, time: p.payPending.length && p.of > 1 ? `${p.of - p.payPending.length} of ${p.of}` : null },
    { label: 'Done', short: 'Done', icon: 'ph-check-circle', done },
  ]
  return (
    <div className="status-tracker">
      {steps.map((s) => (
        <div key={s.label} className={`status-step${s.done ? ' completed' : s.rejected ? ' rejected' : s.active ? ' active' : ''}`}>
          <div className="step-dot"><i className={`ph ${s.done ? 'ph-check' : s.icon}`} /></div>
          <div className="step-lbl"><span className="lbl-long">{s.label}</span><span className="lbl-short" aria-hidden="true">{s.short}</span></div>
          <div className="step-time">{s.time || (s.done ? '' : '—')}</div>
        </div>
      ))}
    </div>
  )
}

function nextStep(o) {
  if (o.status === 'PENDING') return ['info', 'ph-hourglass', <>Waiting for an <b>approver</b> to approve or reject this quotation.</>]
  if (o.status === 'REJECTED') return ['error', 'ph-x-circle', <><b>Rejected</b>: {o.reject_reason}. Use <b>Duplicate</b> below to correct and resubmit it.</>]
  if (o.status === 'CANCELLED') return ['error', 'ph-prohibit', <><b>Cancelled</b>: {o.reject_reason}</>]

  const p = progress(o)
  const readyLines = (o.items || []).filter((it) => readyOf(it) > 0 && balanceOf(it) > 0)
  const openBalance = dispatchOpen(o) && (o.items || []).some((it) => balanceOf(it) > 0)
  const name = (b) => b.do_no || (b.batch_no ? `Batch #${b.batch_no}` : 'the DO')

  const todo = []
  if (readyLines.length > 0) todo.push(<><b>Ship</b> {plural(readyLines.length, 'ready line')} (makes the Delivery Order)</>)
  else if (openBalance) todo.push(<><b>Plant</b> marks finished pieces ready to ship</>)
  // Counts, not document numbers: the Shipments table below lists which DO / PI each one is.
  if (p.piPending.length) todo.push(<><b>Accounts</b> makes {p.piPending.length === 1 ? `the PI for ${name(p.piPending[0])}` : `${p.piPending.length} PIs`}</>)
  if (p.taxPending.length) todo.push(<><b>Accounts</b> attaches {p.taxPending.length === 1 ? `the tax invoice for ${p.taxPending[0].pi_no || 'the PI'}` : `${p.taxPending.length} tax invoices`}</>)
  if (p.payPending.length) {
    const due = p.payPending.reduce((n, b) => n + payState(invoiceTotal(b, o), b.paid).due, 0)
    todo.push(<><b>Accounts</b> records payment: SAR {money(due)} due on {p.payPending.length === 1 ? p.payPending[0].pi_no : `${p.payPending.length} PIs`}</>)
  }

  if (!todo.length) return ['ok', 'ph-check-circle', <>Completed: dispatched, invoiced{(o.batches || []).some((b) => b.paid != null) ? ' and paid in full' : ' and every tax invoice uploaded'}.</>]
  return ['info', 'ph-arrow-right', <>Next: {todo.map((t, i) => <span key={i}>{i ? (i === todo.length - 1 ? ' and ' : ', ') : ''}{t}</span>)}.</>]
}

export default function OrderDialog({ o, history, me, back, closeHref, openBatchPi, onClose, historyLoading, accounts = [], defaultAccount = '', fgPos = null }) {
  const t = totals(o.items, o.transport, o.vat_rate)
  const approved = o.status === 'APPROVED'
  const open = dispatchOpen(o)
  const editPlant = open && can(me, 'plant')
  const { dispatches = [], events = [] } = history || {}
  const lineNo = Object.fromEntries(o.items.map((it) => [it.id, it.item_no]))
  const p = progress(o)
  const readyLines = (o.items || []).filter((it) => readyOf(it) > 0 && balanceOf(it) > 0)
  const [tone, icon, text] = nextStep(o)
  const Hidden = <><input type="hidden" name="id" value={o.id} /><input type="hidden" name="back" value={back} /></>
  const batches = o.batches || []
  const issued = batches.length > 0 || !!o.do_date || !!o.pi_date

  // Secondary actions have words: Duplicate and Edit in the footer, the ones that stop or remove the order
  // (cancel, short close, delete) behind More so they are never one click away from Edit.
  const left = (
    <div className="foot-acts-left">
      {can(me, 'sales') && (
        <Link prefetch={false} className="btn order-act-btn duplicate" href={`/orders/new?from=${o.id}`} title="Duplicate quotation" aria-label="Duplicate quotation">
          <LinkBusy /><i className="ph ph-copy" />
        </Link>
      )}
      {me.role === 'admin' && (
        <Link prefetch={false} className="btn order-act-btn edit" href={`/orders/${o.id}/edit`} title="Edit order" aria-label="Edit order">
          <LinkBusy /><i className="ph ph-pencil-simple" />
        </Link>
      )}

      {['PENDING', 'APPROVED'].includes(o.status) && !batches.length && !o.do_date && can(me, 'approver') && (
        <Modal title={`Cancel ${o.quote_no}`} icon="ph-prohibit" ariaLabel="Cancel order" btnIcon="ph-prohibit" btnClass="btn order-act-btn cancel" size="small">
          <form action={cancelOrder}>
            {Hidden}
            <div className="modal-body">
              <p>Cancelling stops this order for good. It is only possible before any Delivery Order is generated.</p>
              <div className="fg">
                <label htmlFor="cancel-reason">Reason for cancelling <span className="req">*</span></label>
                <textarea id="cancel-reason" name="reason" rows={3} required autoFocus placeholder="e.g. customer withdrew the order" />
              </div>
            </div>
            <ModalFoot label="Cancel Order" icon="ph-prohibit" cls="btn-danger" />
          </form>
        </Modal>
      )}
      {open && can(me, 'plant', 'approver') && (
        <Modal title={`Short close ${o.quote_no}`} icon="ph-scissors" ariaLabel="Short close" btnIcon="ph-scissors" btnClass="btn order-act-btn short" size="small">
          <form action={shortClose}>
            {Hidden}
            <div className="modal-body">
              <p>Stops dispatching the remaining balance of this order. The balance will not ship.</p>
              <div className="fg">
                <label htmlFor="short-reason">Reason for the short close <span className="req">*</span></label>
                <textarea id="short-reason" name="reason" rows={3} required autoFocus placeholder="e.g. customer does not need the balance" />
              </div>
            </div>
            <ModalFoot label="Short Close" icon="ph-scissors" cls="btn-danger" />
          </form>
        </Modal>
      )}
      {me.role === 'admin' && (
        <Modal title={`Delete ${o.quote_no}?`} icon="ph-trash" ariaLabel="Delete order" btnIcon="ph-trash" btnClass="btn order-act-btn delete" size="small">
          <form action={deleteOrder}>
            <input type="hidden" name="id" value={o.id} />
            <TypeToConfirm word={issued ? o.quote_no : null} label="Delete Order" icon="ph-trash">
              <p>Permanently delete <b>{o.quote_no}</b> for <b><bdi>{o.customer_name}</bdi></b>? This can't be undone.</p>
              {issued && (
                <div className="banner error"><i className="ph ph-warning" /><span>
                  This order already has {plural(batches.length || 1, 'Delivery Order')}
                  {batches.some((b) => b.pi_no) || o.pi_date ? ', Proforma Invoices' : ''}
                  {batches.some((b) => b.tax_invoice_path) || o.tax_invoice_path ? ' and uploaded tax invoices' : ''}. All of them, the dispatch history and the timeline are removed.
                </span></div>
              )}
            </TypeToConfirm>
          </form>
        </Modal>
      )}

    </div>
  )

  // Footer keeps only the order's next step (approve, Ship…); per-batch PI and tax invoice are on the batch rows.
  // The action buttons are client components: they get only the data their dialogs read (actionData).
  const act = actionData(o)
  const actBatch = Object.fromEntries(act.batches.map((x) => [x.id, x]))
  const actions = <OrderActions o={act} me={{ role: me.role }} back={back} openBatchPi={openBatchPi} accounts={accounts} defaultAccount={defaultAccount} inDialog />

  return (
    <RouteDialog
      key={o.id}
      icon="ph-package"
      title={<>Order {o.quote_no} <span className={`badge b-${o.status}`}>{STATUS[o.status] || o.status}</span>{o.dispatch_status && <> <Badge s={o.dispatch_status} /></>}</>}
      header={<Tracker o={o} lastDispatch={dispatches[0]?.dispatch_date} />}
      footer={<>{left}{actions}</>}
      closeHref={closeHref}
      onClose={onClose}
    >
      <div className={`banner ${tone}`} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
        <div className="d-flex ai-c gap-8">
          <i className={`ph ${icon}`} />
          <span>{text}</span>
        </div>
        {approved && open && readyLines.length === 0 && can(me, 'plant') && o.items.some((it) => balanceOf(it) - readyOf(it) > 0) && (
          <MarkReadyModal lines={o.items} back={back} label="Mark Ready" btnClass="btn btn-success btn-sm" />
        )}
      </div>

      <section className="profile-section">
        <h2 className="profile-section-ttl">
          <i className="ph ph-package" />Items and dispatch {o.items.length > 0 && <span className="badge b-none">{o.items.length}</span>}
          {open && can(me, 'plant') && o.items.some((it) => balanceOf(it) - readyOf(it) > 0) && (
            <span style={{ marginLeft: 'auto' }}>
              <MarkReadyModal lines={o.items} back={back} label="Mark Ready" btnClass="btn btn-success btn-sm" />
            </span>
          )}
          {editPlant && <span className="ttl-hint">Production changes save straight away.</span>}
        </h2>
        <div className="tbl-wrap">
          <table className="tbl items-tbl">
            <thead>
              <tr>
                <th>#</th>
                <th>Material</th>
                <th className="r">Ordered</th>
                <th className="r" title="Finished goods in the plant FG store: free = not reserved for other orders">In stock</th>
                <th className="r" title="Marked ready and not shipped yet">Ready to ship</th>
                <th className="r">Dispatched</th>
                <th className="r">Balance</th>
                <th>Production</th>
                <th>Dispatch</th>
              </tr>
            </thead>
            <tbody>
              {o.items.map((it) => {
                const balance = balanceOf(it)
                const isDispatched = balance <= 0
                return (
                  <tr key={it.id}>
                    <td className="muted c-no">{it.item_no}</td>
                    <td className="c-mat">
                      <span className="mat-name">{describe(it) || it.description}</span>
                      <span className="mat-sub">
                        {[
                          !describe(it)?.includes(it.color_name) && it.color_name,
                          Number(it.m2) > 0 && (Number(it.qty) > 1 && (it.width && it.length ? (Number(it.width) * Number(it.length)) / 1e6 : it.m2 / it.qty)
                            ? `${money(it.m2)} m² total (${money(it.width && it.length ? (Number(it.width) * Number(it.length)) / 1e6 : it.m2 / it.qty)} m²/pc)`
                            : `${money(it.m2)} m²`),
                          `SAR ${money(it.price)}${Number(it.m2) > 0 ? '/m²' : '/pc'}`
                        ].filter(Boolean).join(' · ')}
                        {' · '}<b>SAR {money(it.total)}</b>
                      </span>
                    </td>
                    <td className="num c-n" data-label="Ordered">{int(it.qty)}</td>
                    <td className="num c-n" data-label="In stock">{stockCell(fgPos, it, balance)}</td>
                    <td className="num c-n" data-label="Ready to ship">{int(it.ready_qty) || <span className="muted">0</span>}</td>
                    <td className="num c-n" data-label="Dispatched">{int(it.dispatched_qty) || 0}</td>
                    <td className="num fw6 c-n" data-label="Balance">{int(balance)}</td>
                    <td className="c-plant">
                      {editPlant && balance > 0 ? (
                        <form action={saveProduction}>
                          {Hidden}
                          <PlantStatus id={it.id} value={it.production_status} coil={it.coil_date} options={PRODUCTION} />
                        </form>
                      ) : balance > 0 ? (
                        <span className={`badge ${PLANT_BADGE[it.production_status] || 'b-none'}`}>
                          {prodLabel(it.production_status)}{it.coil_date && ` · ${day(it.coil_date)}`}
                        </span>
                      ) : <span className="muted">—</span>}
                    </td>
                    <td className="c-st">
                      <div className="d-iflex ai-c gap-6">
                        <span className={`badge ${isDispatched ? 'b-ok' : Number(it.dispatched_qty) > 0 ? 'b-info' : Number(it.ready_qty) > 0 ? 'b-teal' : 'b-none'}`}>
                          {isDispatched ? 'Dispatched' : Number(it.dispatched_qty) > 0 ? 'Partial' : Number(it.ready_qty) > 0 ? 'Ready' : 'Not yet'}
                        </span>
                        {editPlant && !isDispatched && balance - readyOf(it) > 0 && (
                          <MarkReadyModal lines={[it]} back={back} label={readyOf(it) > 0 ? 'Add ready' : 'Ready'} ariaLabel={readyOf(it) > 0 ? 'Add ready' : 'Mark ready'}
                            icon={readyOf(it) > 0 ? 'ph-plus' : 'ph-check-circle'} btnClass={`btn btn-ghost btn-sm${readyOf(it) > 0 ? ' ic-only' : ''}`} />
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <div className="sum mt-16">
          <div>Subtotal <b>{money(t.subtotal)}</b></div>
          <div>Transport <b>{money(t.transport)}</b></div>
          <div>VAT {vatPct(o.vat_rate)} <b>{money(t.vat)}</b></div>
          <div className="grand">Total (SAR) <b>{money(t.total)}</b></div>
        </div>
      </section>

      {history?.rm?.length > 0 && (
        <section className="profile-section">
          <h2 className="profile-section-ttl">
            <i className="ph ph-stack" />Raw material used <span className="badge b-none">{history.rm.length}</span>
          </h2>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>Production report</th><th>Material</th><th>Batch</th><th className="r">Qty used</th></tr></thead>
              <tbody>
                {history.rm.map((r, i) => (
                  <tr key={i}>
                    <td className="nowrap" data-label="Production report"><span className="fw6">{r.dpr}</span><span className="mat-sub">{day(r.date)}</span></td>
                    <td data-label="Material"><span className="mat-name">{r.name}</span><span className="mat-sub">{r.code}</span></td>
                    <td className="nowrap" data-label="Batch">{r.batch === 'OPENING' ? 'Opening stock' : r.batch || '—'}</td>
                    <td className="num nowrap" data-label="Qty used">{int(r.qty)} <span className="muted text-xs">{r.uom}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted text-xs" style={{ margin: '8px 0 0' }}>From the production reports that made this order&apos;s pieces. A report that also made other orders is shown whole.</p>
        </section>
      )}

      {batches.length > 0 && (
        <section className="profile-section">
          <h2 className="profile-section-ttl">
            <i className="ph ph-truck" />Shipments and billing {batches.length > 0 && <span className="badge b-none">{batches.length}</span>}
          </h2>
          <div className="tbl-wrap">
            <table className="tbl batch-tbl">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Delivery Order</th>
                  <th>Truck</th>
                  <th>Billing</th>
                  <th>Payment</th>
                  <th className="r">Documents</th>
                </tr>
              </thead>
              <tbody>
                {/* Billing is one step per shipment in two parts: 1 make the PI, 2 attach the tax invoice. */}
                {batches.map((b) => (
                  <tr key={b.id}>
                    <td className="fw6 muted">{b.batch_no}</td>
                    <td><b className="doc-ref">{b.do_no}</b><div className="muted text-sm">{day(b.do_date)}</div></td>
                    <td>
                      {[b.vehicle_no, b.driver].filter(Boolean).join(' · ') || <span className="muted">—</span>}
                      {Number(b.transport) > 0 && <div className="muted text-sm">Transport SAR {money(b.transport)}</div>}
                    </td>
                    <td>
                      <div className="row-acts wrap">
                        {!b.pi_no ? <span className="badge b-warn">1 of 2: PI to make</span>
                          : !b.tax_invoice_path ? <span className="badge b-warn">2 of 2: invoice to upload</span>
                            : <span className="badge b-ok"><i className="ph ph-check" />Billed</span>}
                        {approved && !b.pi_no && can(me, 'accounts') && (
                          <PiAction o={act} batch={actBatch[b.id]} back={back} autoOpen={String(openBatchPi) === String(b.id)} />
                        )}
                        {approved && b.pi_no && !b.tax_invoice_path && can(me, 'accounts') && (
                          <TaxAction o={act} b={actBatch[b.id]} back={back} label="Invoice" />
                        )}
                      </div>
                      {b.pi_no && <div className="muted text-sm"><span className="doc-ref">{b.pi_no}</span> · {day(b.pi_date)}</div>}
                    </td>
                    <td>
                      {/* Payment against this PI: state, what came in of the total, and Record Payment while a balance is left */}
                      {!b.pi_no || b.paid == null ? <span className="muted">—</span> : (() => {
                        const ps = payState(invoiceTotal(b, o), b.paid)
                        return (
                          <>
                            <div className="row-acts wrap">
                              <span className={`badge ${PAY_BADGE[ps.state][1]}`}>{ps.state === 'PAID' && <i className="ph ph-check" />}{PAY_BADGE[ps.state][0]}</span>
                              {approved && ps.state !== 'PAID' && can(me, 'accounts') && <PaymentAction o={act} b={actBatch[b.id]} accounts={accounts} defaultAccount={defaultAccount} back={back} />}
                            </div>
                            <div className="muted text-sm">
                              SAR {money(ps.paid)} of {money(ps.total)}{ps.state === 'PARTIAL' && <> · <b>{money(ps.due)} due</b></>}
                            </div>
                          </>
                        )
                      })()}
                    </td>
                    <td className="r">
                      <div className="row-acts wrap">
                        <DocView href={`/orders/${o.id}/print/do?batch=${b.id}`} icon="ph-truck" label="DO" title={`Delivery Order ${b.do_no}`} />
                        {b.pi_no && <DocView href={`/orders/${o.id}/print/pi?batch=${b.id}`} icon="ph-receipt" label="PI" title={`Proforma Invoice ${b.pi_no}`} />}
                        {b.tax_invoice_path && <DocView href={`/orders/${o.id}/tax-invoice?batch=${b.id}`} icon="ph-paperclip" label="Tax inv." title={`Tax Invoice ${b.pi_no}`} />}
                        {approved && b.tax_invoice_path && can(me, 'accounts') && (
                          <TaxAction o={act} b={actBatch[b.id]} back={back} label="Replace" />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {o.payments?.length > 0 && (
            <>
              <h3 className="profile-section-ttl mt-16" style={{ fontSize: '0.875rem' }}>
                <i className="ph ph-money" />Payments received <span className="badge b-none">SAR {money(o.payments.reduce((n, x) => n + Number(x.amount), 0))}</span>
              </h3>
              <div className="tbl-wrap">
                <table className="tbl">
                  <thead>
                    <tr><th>Date</th><th>PI</th><th className="r">Amount (SAR)</th><th>Paid by</th><th>Reference</th><th>Entered by</th>{approved && can(me, 'accounts') && <th><span className="sr-only">Undo</span></th>}</tr>
                  </thead>
                  <tbody>
                    {o.payments.map((x) => (
                      <tr key={x.id}>
                        <td className="nowrap" data-label="Date">{day(x.paid_on)}</td>
                        <td className="doc-ref" data-label="PI">{batches.find((b) => b.id === x.batch_id)?.pi_no || '—'}</td>
                        <td className="num fw6" data-label="Amount (SAR)">{money(x.amount)}</td>
                        <td data-label="Paid by">{x.method}</td>
                        <td data-label="Reference">{x.reference || <span className="muted">—</span>}{x.note && <div className="muted text-sm">{x.note}</div>}</td>
                        <td className="nowrap" data-label="Entered by">{x.by_name}</td>
                        {approved && can(me, 'accounts') && (
                          <td data-label="">
                            <Modal title="Remove payment" icon="ph-arrow-counter-clockwise" label="Undo" btnIcon="ph-arrow-counter-clockwise" btnClass="btn btn-ghost btn-sm" size="small">
                              <form action={deletePayment}>
                                {Hidden}<input type="hidden" name="payment_id" value={x.id} />
                                <div className="modal-body">
                                  <p>Remove the payment of <b>SAR {money(x.amount)}</b> received on <b>{day(x.paid_on)}</b>? Its invoice goes back to the balance it had before.</p>
                                </div>
                                <ModalFoot label="Remove payment" icon="ph-arrow-counter-clockwise" cls="btn-danger" />
                              </form>
                            </Modal>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}

      {historyLoading && !dispatches.length && !events.length && (
        <div className="muted text-sm" style={{ padding: '16px 20px', display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="link-busy" style={{ display: 'inline-block' }} />
          <span>Loading dispatch history and timeline…</span>
        </div>
      )}

      {dispatches.length > 0 && (
        <section className="profile-section">
          <h2 className="profile-section-ttl"><i className="ph ph-truck" />Dispatch history {dispatches.length > 0 && <span className="badge b-none">{dispatches.length}</span>}</h2>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Date</th><th>Line</th><th className="r">Qty (PCS)</th><th>Vehicle No</th><th>Transporter</th><th>LR No</th><th>Driver</th><th>By</th>
                </tr>
              </thead>
              <tbody>
                {dispatches.map((d) => (
                  <tr key={d.id}>
                    <td className="nowrap">{day(d.dispatch_date)}</td>
                    <td>{lineNo[d.order_item_id]}</td>
                    <td className="num fw6">{int(d.qty)}</td>
                    <td>{d.vehicle_no || <span className="muted">—</span>}</td>
                    <td>{d.transporter || <span className="muted">—</span>}</td>
                    <td>{d.lr_no || <span className="muted">—</span>}</td>
                    <td>{d.driver || <span className="muted">—</span>}</td>
                    <td className="nowrap">{d.by_name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <details className="profile-section disclosure">
        <summary className="profile-section-ttl">
          <i className="ph ph-storefront" />Customer and order details
          <span className="ttl-hint"><bdi>{o.customer_name}</bdi> · {o.salesperson_name} · SAR {money(t.total)}</span>
          <i className="ph ph-caret-down disc-caret" aria-hidden="true" />
        </summary>
        <div className="detail-grid">
          <Dr k="Customer" v={<CustName name={o.customer_name} />} span="span2" />
          <Dr k="Customer code" v={o.customer_code} />
          <Dr k="Contact" v={o.contact_no} />
          <Dr k="VAT no" v={o.vat_no} />
          <Dr k="CR no" v={o.cr_no} />
          <Dr k="Address" v={o.address} span="full" />
          <Dr k="Quote date" v={day(o.quote_date)} />
          <Dr k="Salesperson" v={o.salesperson_name} />
          <Dr k="Delivery Orders" v={batches.length > 0 ? String(batches.length) : o.doc_no} />
          <Dr k="Order total" v={<b>SAR {money(t.total)}</b>} />
          {o.action_by && <Dr k={`${o.status === 'PENDING' ? 'Action' : cap(o.status)} by`} v={<>{o.action_by}<br /><span className="muted text-sm">{stamp(o.action_at)}</span></>} />}
          <Dr k="Short close reason" v={o.short_close_reason} span="full" />
          <Dr k="Notes" v={o.notes} span="full" />
        </div>
        <div className="docs doc-line">
          <span className="muted text-sm">Documents:</span>
          <DocView href={`/orders/${o.id}/print/quote`} icon="ph-file-text" label="Quotation" />
          {!batches.length && o.do_date && <DocView href={`/orders/${o.id}/print/do`} icon="ph-truck" label="Delivery Order" />}
          {!batches.length && o.pi_date && <DocView href={`/orders/${o.id}/print/pi`} icon="ph-receipt" label="Proforma Invoice" />}
          {!batches.length && o.tax_invoice_path && <DocView href={`/orders/${o.id}/tax-invoice`} icon="ph-paperclip" label="Tax Invoice" />}
        </div>
      </details>

      {events.length > 0 && (
        <details className="profile-section disclosure">
          <summary className="profile-section-ttl">
            <i className="ph ph-clock-counter-clockwise" />Timeline {events.length > 0 && <span className="badge b-none">{events.length}</span>}
            <span className="ttl-hint">Last: {events[0].action}, {stamp(events[0].at)}</span>
            <i className="ph ph-caret-down disc-caret" aria-hidden="true" />
          </summary>
          <ul className="timeline">
            {events.map((e) => (
              <li key={e.id}>
                <span className="tl-at">{stamp(e.at)}</span>
                <span className="tl-what"><b>{e.action}</b> · {e.by_name}{e.detail && <span className="muted">{e.detail}</span>}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </RouteDialog>
  )
}
