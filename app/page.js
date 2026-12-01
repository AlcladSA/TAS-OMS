import Link from 'next/link'
import { db, orderCounts, requireRole } from '@/lib/server'
import { DISPATCH, STATUS, can, day, money, totals } from '@/lib/tas'
import { invTodo } from '@/lib/todo'
import { CustName, LinkBusy } from './ui'
import OrderActions from './orders/OrderActions'

export const metadata = { title: 'Dashboard' }

// One tile of a pipeline row.
function Tile({ href, icon, n, label, sub }) {
  const active = n > 0
  return (
    <Link prefetch={false} href={href} className={`dash-stat${active ? ' is-active' : ' is-zero'}`}>
      <div className="dash-stat-top">
        <i className={`ph ${icon}`} />
        <i className="ph ph-caret-right stat-caret" />
      </div>
      <div className="dash-stat-num">{n}</div>
      <div className="dash-stat-lbl">{label}</div>
      <div className="dash-stat-sub">{sub}</div>
    </Link>
  )
}

export default async function Dashboard() {
  const me = await requireRole()
  const boss = ['admin', 'manager'].includes(me.role)

  const [c, inv, { data: events }, { data: rawRecent }] = await Promise.all([
    orderCounts(me.role === 'sales' ? me.id : null),
    boss ? invTodo() : { po: 0, grn: 0, qc: 0, toPlan: 0, toPlanPcs: 0 },
    db().from('order_events')
      .select('id, at, by_name, action, detail, order_id, order:orders(quote_no, customer_name)')
      .order('id', { ascending: false }).limit(14),
    db().from('orders')
      .select('id, quote_no, quote_date, customer_name, status, dispatch_status, doc_no, transport, vat_rate, batches:order_batches(id, do_no, do_date, pi_no, pi_date, tax_invoice_path), items:order_items(qty, m2, price, total)')
      .not('status', 'in', '("REJECTED","CANCELLED")')
      .order('id', { ascending: false })
      .limit(30),
  ])

  const all = (rawRecent || []).map((o) => {
    const bs = o.batches || []
    return {
      ...o,
      total: totals(o.items || [], o.transport, o.vat_rate).total,
      needPi: o.status === 'APPROVED' && bs.some((b) => b.do_date && !b.pi_no),
      needTax: o.status === 'APPROVED' && bs.some((b) => b.pi_no && !b.tax_invoice_path),
    }
  })
  const recent = all.slice(0, 8)
  // shortcut: the to-do list looks at the latest 30 orders only, query the waiting orders directly if older ones get missed
  const todo = all.filter((o) => (o.status === 'PENDING' && can(me, 'approver')) || o.needPi || o.needTax).slice(0, 6)
  // The home page shows order and stock events; settings, user and list changes stay in the full log.
  const feed = (events || []).filter((ev) => !/^(Settings|User|Item list)/.test(ev.action)).slice(0, 6)
  const facClear = !(inv.po || inv.grn || inv.toPlan || inv.qc)
  const toApprove = c.PENDING || 0
  const inProduction = c.AWAIT_DISPATCH || 0
  const readyToShip = c.AWAIT_DO || 0
  const billing = (c.AWAIT_PI || 0) + (c.AWAIT_TAX || 0) + (c.AWAIT_PAYMENT || 0)
  const totalActionItems = toApprove + billing

  return (
    <div className="dash">
      <div className="dash-head">
        <div>
          <h2 className="dash-hi">Good day, {me.full_name}</h2>
          <div className="dash-role-row">
            <span className="dash-role">{me.role} · {day(new Date())}</span>
            {totalActionItems > 0 ? (
              <span className="badge b-warn ml-6">
                <i className="ph ph-warning-circle" />
                {totalActionItems} action needed
              </span>
            ) : (
              <span className="badge b-ok ml-6">
                <i className="ph ph-check" />
                All clear
              </span>
            )}
          </div>
        </div>
        <div className="dash-acts">
          {can(me, 'sales') && (
            <Link prefetch={false} href="/orders/new" className="btn btn-primary btn-sm">
              <LinkBusy /><i className="ph ph-plus" />New quotation
            </Link>
          )}
          {can(me, 'plant') && (
            <Link prefetch={false} href="/production/dpr/new" className="btn btn-ghost btn-sm">
              <LinkBusy /><i className="ph ph-gear-six" />Enter shift output
            </Link>
          )}
          {can(me, 'plant') && (
            <Link prefetch={false} href="/inventory/issue/new" className="btn btn-ghost btn-sm">
              <LinkBusy /><i className="ph ph-arrows-left-right" />Issue to line
            </Link>
          )}
          {can(me, 'buying') && (
            <Link prefetch={false} href="/inventory/po/new" className="btn btn-ghost btn-sm">
              <LinkBusy /><i className="ph ph-shopping-cart" />New PO
            </Link>
          )}
        </div>
      </div>

      <section className="card" aria-labelledby="h-todo">
        <div className="dash-card-head">
          <h2 id="h-todo"><i className="ph ph-bell-ringing" />Needs you{todo.length ? <span className="badge b-warn">{todo.length}</span> : null}</h2>
          <Link prefetch={false} href="/orders">All active orders ({c.ACTIVE || 0}) →</Link>
        </div>
        {todo.map((o) => (
          <div key={o.id} className="dash-todo-row">
            <span className="dash-todo-ic" aria-hidden="true"><i className={`ph ${o.status === 'PENDING' ? 'ph-hourglass' : o.needPi ? 'ph-receipt' : 'ph-upload-simple'}`} /></span>
            <div className="dash-todo-main">
              <div className="dash-todo-what">
                {o.status === 'PENDING' ? 'Quote to approve' : o.needPi ? 'PI to make' : 'Tax invoice to upload'}
                <Link prefetch={false} href={`/orders?view=${o.id}`} className="qno">{o.quote_no}</Link>
              </div>
              <div className="dash-todo-who"><CustName name={o.customer_name} /></div>
            </div>
            <div className="dash-todo-amt">
              <span className="num fw7">SAR {money(o.total)}</span>
              <span className="muted text-xs">{day(o.quote_date)}</span>
            </div>
            <div className="dash-todo-acts">
              {o.status === 'PENDING' ? (
                <OrderActions o={o} me={{ role: me.role }} back="/" />
              ) : o.needPi ? (
                <Link prefetch={false} href={`/orders?view=${o.id}&open_batch_pi=1`} className="btn btn-success"><i className="ph ph-receipt" />Make PI</Link>
              ) : (
                <Link prefetch={false} href={`/orders?view=${o.id}`} className="btn btn-warn"><i className="ph ph-upload-simple" />Upload invoice</Link>
              )}
            </div>
          </div>
        ))}
        {!todo.length && <div className="dash-clear flat"><i className="ph ph-check-circle" />You&apos;re all caught up. Nothing is waiting on you.</div>}
      </section>

          <section className="dash-sec" aria-labelledby="h-pipe">
            <div className="dash-sec-head">
              <h2 id="h-pipe">Order pipeline</h2>
            </div>
            <div className="dash-stat-grid slim flow">
              <Tile
                href="/orders?status=PENDING"
                icon="ph-hourglass"
                n={toApprove}
                label="1. To approve"
                sub={toApprove === 1 ? '1 quote' : `${toApprove} quotes`}
              />
              <Tile
                href="/orders?status=AWAIT_DISPATCH"
                icon="ph-package"
                n={inProduction}
                label="2. In production"
                sub={inProduction === 1 ? '1 order' : `${inProduction} orders`}
              />
              <Tile
                href="/orders?status=AWAIT_DO"
                icon="ph-truck"
                n={readyToShip}
                label="3. Ready to ship"
                sub={readyToShip === 1 ? '1 order' : `${readyToShip} orders`}
              />
              <Tile
                href="/orders?status=AWAIT_PI"
                icon="ph-receipt"
                n={billing}
                label="4. Billing"
                sub={billing > 0 ? `${c.AWAIT_PI || 0} PI · ${c.AWAIT_TAX || 0} tax invoice · ${c.AWAIT_PAYMENT || 0} payment due` : 'None pending'}
              />
            </div>
          </section>

          {boss && (
            <section className="dash-sec" aria-labelledby="h-fac">
              <div className="dash-sec-head">
                <h2 id="h-fac">Factory and stock</h2>
                <Link prefetch={false} href="/inventory">Inventory →</Link>
              </div>
              {facClear ? (
                <div className="dash-clear"><i className="ph ph-check-circle" />All clear: nothing to buy, receive, plan or check.</div>
              ) : (
              <div className="dash-stat-grid slim">
                <Tile
                  href="/inventory/po"
                  icon="ph-shopping-cart"
                  n={inv.po}
                  label="RM Purchase"
                  sub={`${inv.po} waiting`}
                />
                <Tile
                  href="/inventory/grn"
                  icon="ph-truck"
                  n={inv.grn}
                  label="Receive and check"
                  sub={inv.grn === 1 ? '1 delivery' : `${inv.grn} deliveries`}
                />
                <Tile
                  href="/production"
                  icon="ph-calendar-check"
                  n={inv.toPlan}
                  label="Shortages"
                  sub={inv.toPlanPcs > 0 ? `${inv.toPlanPcs} PCS needed` : 'None'}
                />
                <Tile
                  href="/production/qc"
                  icon="ph-seal-check"
                  n={inv.qc}
                  label="Check pieces"
                  sub={inv.qc === 1 ? '1 row waiting' : `${inv.qc} rows waiting`}
                />
              </div>
              )}
            </section>
          )}

      <div className="dash-grid">
        <div className="dash-main">

          <section className="card" aria-labelledby="h-recent">
            <div className="dash-card-head">
              <h2 id="h-recent"><i className="ph ph-list-checks" />Recent orders</h2>
              <Link prefetch={false} href="/orders?show=all">All orders →</Link>
            </div>
            <div className="tbl-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Quote no</th>
                    <th>Customer</th>
                    <th>Status</th>
                    <th>Date</th>
                    <th className="r">Total (SAR)</th>
                    <th className="r">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((o) => {
                    const { needPi, needTax } = o
                    return (
                      <tr key={o.id}>
                        <td className="nowrap">
                          <Link prefetch={false} href={`/orders?view=${o.id}`} className="qno">{o.quote_no}</Link>
                        </td>
                        <td className="fw6 c-cust">
                          <CustName name={o.customer_name} />
                        </td>
                        <td className="nowrap">
                          <span className={`badge b-${o.status}`}>{STATUS[o.status] || o.status}</span>{' '}
                          {o.status === 'APPROVED' && DISPATCH[o.dispatch_status] && (
                            <span className={`badge ${DISPATCH[o.dispatch_status][1]}`}>{DISPATCH[o.dispatch_status][0]}</span>
                          )}
                        </td>
                        <td className="nowrap muted text-xs">{day(o.quote_date)}</td>
                        <td className="num fw6 nowrap r">{money(o.total)}</td>
                        <td className="nowrap r">
                          {needPi ? (
                            <Link prefetch={false} href={`/orders?view=${o.id}&open_batch_pi=1`} className="btn btn-xs btn-success" title="Make PI">
                              <i className="ph ph-receipt" />PI
                            </Link>
                          ) : needTax ? (
                            <Link prefetch={false} href={`/orders?view=${o.id}`} className="btn btn-xs btn-warn" title="Upload invoice">
                              <i className="ph ph-upload-simple" />INV
                            </Link>
                          ) : (
                            <Link prefetch={false} href={`/orders?view=${o.id}`} className="btn btn-xs btn-ghost">
                              View
                            </Link>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                  {!recent.length && <tr><td colSpan={6} className="c muted">No orders yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <div className="dash-side">
          <section className="card" aria-labelledby="h-act">
            <div className="dash-card-head">
              <h2 id="h-act"><i className="ph ph-clock-counter-clockwise" />Latest activity</h2>
              {boss && <Link prefetch={false} href="/admin/activity">Full log →</Link>}
            </div>
            <div className="dash-activity-list">
              {feed.map((ev, i) => {
                // Consecutive events on the same order share one header.
                const same = i > 0 && feed[i - 1].order_id === ev.order_id
                return (
                  <div key={ev.id} className="dash-activity-item">
                    <div className="dash-act-acts">
                      <span className="fw6 text-sm">{ev.action}</span>
                      {!same && ev.order?.quote_no && <Link prefetch={false} href={`/orders?view=${ev.order_id}`} className="qno">{ev.order.quote_no}</Link>}
                      <span className="text-xs muted dash-act-by">{ev.by_name || 'System'} · {day(ev.at)}</span>
                    </div>
                    {ev.detail && <p className="dash-act-detail" title={ev.detail}>{ev.detail}</p>}
                  </div>
                )
              })}
              {!feed.length && <div className="c muted dash-activity-item">No activity yet.</div>}
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
