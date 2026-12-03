import { cache } from 'react'
import { cookies, headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { createServerClient } from '@supabase/ssr'
import { createClient } from '@supabase/supabase-js'
import { can, nextCode } from './tas'

// Session-aware client: only for sign-in, sign-out and "who is logged in".
export async function authClient() {
  const store = await cookies()
  return createServerClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => store.getAll(),
      // Throws inside Server Components (read-only cookies); proxy.js keeps the session fresh.
      setAll: (list) => { try { list.forEach(({ name, value, options }) => store.set(name, value, options)) } catch {} },
    },
  })
}

// Service-role client for all data. Tables have RLS with no policies, so this
// server is the only way in and role checks live in requireRole().
let admin
export const db = () =>
  (admin ??= createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  }))

// Signed-in user id, as verified by proxy.js for this request (one Supabase Auth call per request, not two).
// Falls back to asking Supabase if the header is missing, e.g. a route the proxy matcher skips.
export const sessionUserId = cache(async () => {
  const id = (await headers()).get('x-tas-user')
  if (id) return id
  const { data: { user } } = await (await authClient()).auth.getUser()
  return user?.id || null
})

export const currentUser = cache(async () => {
  const id = await sessionUserId()
  if (!id) return null
  const { data } = await db().from('profiles').select('*').eq('id', id).maybeSingle()
  return data?.active ? data : null
})

// No roles = any signed-in user.
export async function requireRole(...roles) {
  const me = await currentUser()
  if (!me) redirect('/login')
  if (roles.length && !can(me, ...roles)) go('/orders', 'error', 'You are not allowed to do that.')
  return me
}

// Redirect with a flash message (?error= or ?ok=), shown as a toast by the Shell.
export function go(path, kind, msg) {
  redirect(`${path}${path.includes('?') ? '&' : '?'}${kind}=${encodeURIComponent(msg)}`)
}

// Orders with a DO batch still waiting for its PI, or a PI batch still waiting for its tax invoice.
// An order can have several DOs: the order-level pi_date / tax_invoice_path only say that the first PI
// or some tax invoice exists, so the PI and tax queues also look at the batches.
export const batchQueues = cache(async () => {
  const rows = await fetchAll(() => db().from('order_batches')
    .select('order_id, do_date, pi_no, tax_invoice_path, order:orders!inner(status)')
    .eq('order.status', 'APPROVED').or('pi_no.is.null,tax_invoice_path.is.null'))
  const ids = (f) => [...new Set(rows.filter(f).map((b) => b.order_id))]
  // PIs not paid in full (migrate-023; none before it runs, so orders don't all turn "Payment due" at once).
  const unpaid = await fetchAll(() => db().from('order_batches')
    .select('order_id, order:orders!inner(status)').eq('order.status', 'APPROVED').not('pi_no', 'is', null).eq('paid_full', false))
    .catch(() => [])
  return { pi: ids((b) => b.do_date && !b.pi_no), tax: ids((b) => b.pi_no && !b.tax_invoice_path), pay: [...new Set(unpaid.map((b) => b.order_id))] }
})
const inList = (ids) => `id.in.(${ids.length ? ids.join(',') : '-1'})`

// Work queues (orders list ?status= values beyond the plain statuses). b = batchQueues().
// Flow: approval -> DO -> plant dispatch (alongside PI -> tax invoice, per DO batch).
export const QUEUES = {
  // Still moving: waiting for approval, or approved but DO / dispatch / PI / tax invoice not all done.
  // Still moving: an order stays active until every PI is paid in full (b.pay).
  ACTIVE: (q, b) => q.in('status', ['PENDING', 'APPROVED'])
    .or(`pi_date.is.null,do_date.is.null,tax_invoice_path.is.null,dispatch_status.in.(PENDING,PARTIAL),${inList([...(b?.pi || []), ...(b?.tax || []), ...(b?.pay || [])])}`),
  AWAIT_DO: (q) => q.eq('status', 'APPROVED').is('do_date', null),
  AWAIT_DISPATCH: (q) => q.eq('status', 'APPROVED').in('dispatch_status', ['PENDING', 'PARTIAL']),
  AWAIT_PI: (q, b) => q.eq('status', 'APPROVED').or(`and(do_date.not.is.null,pi_date.is.null),${inList(b?.pi || [])}`),
  AWAIT_TAX: (q, b) => q.eq('status', 'APPROVED').or(`and(pi_date.not.is.null,tax_invoice_path.is.null),${inList(b?.tax || [])}`),
  AWAIT_PAYMENT: (q, b) => q.eq('status', 'APPROVED').or(inList(b?.pay || [])),
}
// "My Work" on Orders and the Orders badge: the queues where this role holds the next button. Admin, manager and
// sales have none (they use Active). SHIP = approved orders with pieces marked ready that are not shipped yet.
export const MY_WORK = { approver: ['PENDING'], plant: ['AWAIT_DISPATCH'], operations: ['SHIP'], accounts: ['AWAIT_PI', 'AWAIT_TAX', 'AWAIT_PAYMENT'] }
export const myWorkIds = cache(async (role) => {
  const keys = MY_WORK[role]
  if (!keys) return null
  const b = keys.some((k) => BATCH_KEYS.includes(k)) ? await batchQueues() : null
  const sets = await Promise.all(keys.map((k) => (k === 'SHIP'
    ? fetchAll(() => db().from('order_items').select('order_id, orders!inner(status)').eq('orders.status', 'APPROVED').gt('ready_qty', 0).gt('balance_qty', 0))
      .then((r) => r.map((x) => x.order_id))
    : fetchAll(() => filterOrders(db().from('orders').select('id'), k, b)).then((r) => r.map((x) => x.id)))))
  return [...new Set(sets.flat())]
})
export const QUEUE_MINE = (q, ids) => q.or(inList(ids))

// Order counts by status and work queue ('ALL', 'PENDING', 'ACTIVE', 'AWAIT_DO', …), optionally for one
// salesperson. One query via order_counts() (migrate-013 counts batches too, and says so with V = 2; migrate-014
// adds LINES, the open plant lines, with V = 3; migrate-023 adds payments (AWAIT_PAYMENT, and ACTIVE until paid) with V = 4);
// with the older migrate-009 function the three batch-aware queues are counted here instead.
// cache(): the sidebar badges and the Orders tiles share it per request.
const COUNT_KEYS = ['ALL', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'ACTIVE', 'AWAIT_DO', 'AWAIT_DISPATCH', 'AWAIT_PI', 'AWAIT_TAX', 'AWAIT_PAYMENT']
const BATCH_KEYS = ['ACTIVE', 'AWAIT_PI', 'AWAIT_TAX', 'AWAIT_PAYMENT']
export const orderCounts = cache(async (salesperson = null) => {
  const { data, error } = await db().rpc('order_counts', { p_salesperson: salesperson })
  if (!error && data?.V >= 4) return data
  const b = await batchQueues()
  const keys = !error && data ? BATCH_KEYS : COUNT_KEYS
  const n = await Promise.all(keys.map(async (k) => {
    let q = db().from('orders').select('id', { count: 'exact', head: true })
    if (salesperson) q = q.eq('salesperson_id', salesperson)
    return (await filterOrders(q, k === 'ALL' ? '' : k, b)).count || 0
  }))
  return { ...(!error && data), ...Object.fromEntries(keys.map((k, i) => [k, n[i]])) }
})

// Order lines the plant still has to dispatch (the Plant Dispatch badge counts lines, like that page).
// Only until migrate-014 runs: then order_counts() returns this as LINES, counted in SQL.
export const openLineCount = cache(async () => {
  const rows = await fetchAll(() => db().from('order_items').select('qty, dispatched_qty, order:orders!inner(status, dispatch_status)')
    .eq('order.status', 'APPROVED'))
  return rows.filter((it) => it.order.dispatch_status !== 'SHORT_CLOSED' && Number(it.qty) > (Number(it.dispatched_qty) || 0)).length
})

// Every row of a query: Supabase returns at most 1000 per request, so read in pages.
// make() builds a fresh query each time (a query can only run once).
export async function fetchAll(make) {
  const out = []
  for (let i = 0; ; i += 1000) {
    const { data, error } = await make().range(i, i + 999)
    if (error) throw error
    out.push(...data)
    if (data.length < 1000) return out
  }
}

// A set-returning RPC read in full (Supabase stops at 1,000 rows), as { data, error } like a plain rpc() call.
// order: a column to page by when the function's own result has no fixed order.
export const rpcAll = (fn, args, order) =>
  fetchAll(() => (order ? db().rpc(fn, args).order(order) : db().rpc(fn, args))).then((data) => ({ data, error: null }), (error) => ({ data: null, error }))

// b = batchQueues(), needed for ACTIVE, AWAIT_PI and AWAIT_TAX.
export const filterOrders = (q, status, b) => (QUEUES[status] ? QUEUES[status](q, b) : status ? q.eq('status', status) : q)

// Order, lines and DO/PI batches (with their lines) in one round trip, or null. No permission check, so it can
// start before the user is known: show it only through findOrder(). cache(): a page and its generateMetadata
// (tab title) share one fetch per request.
export const fetchOrder = cache(async (id) => {
  if (!/^\d+$/.test(String(id))) return null
  const { data: o } = await db().from('orders')
    .select('*, items:order_items(*), batches:order_batches(*, items:batch_items(*, order_item:order_items(*)))')
    .eq('id', id).maybeSingle()
  if (!o) return null
  o.items.sort((a, b) => a.item_no - b.item_no)
  o.batches = (o.batches || []).sort((a, b) => a.batch_no - b.batch_no)
  await attachPayments([o])
  return o
})

// Payments received (migrate-023) onto orders already loaded: o.payments (newest first) and b.paid per PI.
// Read on their own so the orders pages keep working on a database that hasn't run migrate-023 yet.
export async function attachPayments(orders) {
  const ids = orders.map((o) => o.id)
  const { data, error } = ids.length
    ? await db().from('payments').select('*').in('order_id', ids).order('paid_on', { ascending: false }).order('id', { ascending: false })
    : { data: [] }
  // No table yet: payments stay null and the screens show no payment buttons.
  for (const o of orders) {
    o.payments = error ? null : (data || []).filter((p) => p.order_id === o.id)
    for (const b of o.batches || []) b.paid = error ? null : o.payments.filter((p) => p.batch_id === b.id).reduce((n, p) => n + Number(p.amount), 0)
  }
  return orders
}
// Order with its lines, or null; sales users only ever see their own orders.
export const findOrder = async (id, me) => {
  const o = await fetchOrder(String(id))
  return o && !(me.role === 'sales' && o.salesperson_id !== me.id) ? o : null
}
export const getOrder = async (id, me) => (await findOrder(id, me)) ?? notFound()

// Dispatches and timeline of one order, for its profile dialog (call only after findOrder allowed it).
export async function orderHistory(id) {
  const [{ data: dispatches }, { data: events }] = await Promise.all([
    db().from('dispatches').select('*').eq('order_id', id).order('id', { ascending: false }),
    db().from('order_events').select('*').eq('order_id', id).order('id', { ascending: false }),
  ])
  return { dispatches: dispatches || [], events: events || [], rm: await orderRmUsed(id) }
}

// Raw material used to make an order: the production reports (DPRs) that made pieces for its lines, and the RM
// each of them took off the line, by batch. A DPR made for several orders (a clubbed plan) is listed whole.
async function orderRmUsed(id) {
  const { data: pis } = await db().from('plan_items').select('id').eq('order_id', id)
  if (!pis?.length) return []
  const { data: made } = await db().from('production_items').select('production:productions(dpr_no, prod_date)').in('plan_item_id', pis.map((p) => p.id))
  const dprs = new Map((made || []).filter((r) => r.production?.dpr_no).map((r) => [r.production.dpr_no, r.production.prod_date]))
  if (!dprs.size) return []
  const { data: moves } = await db().from('stock_moves').select('ref_no, qty, batch_no, m:materials(code, name, uom)')
    .eq('ref_type', 'USE').in('ref_no', [...dprs.keys()]).order('id')
  return (moves || []).map((v) => ({ dpr: v.ref_no, date: dprs.get(v.ref_no), code: v.m?.code, name: v.m?.name, uom: v.m?.uom, batch: v.batch_no, qty: -Number(v.qty) }))
}

// Timeline / activity-log entry; orderId null for actions that aren't about one order (settings, users, imports).
// Supabase returns errors instead of throwing, so a failed log never blocks the action.
export const logEvent = (orderId, me, action, detail = null) =>
  db().from('order_events').insert({ order_id: orderId, by_name: me.full_name, action, detail })

/** Compute the next automatic customer code (CUS-001, CUS-002, …) from all existing customers. */
export async function nextCustomerCode() {
  const rows = await fetchAll(() => db().from('customers').select('code'))
  return nextCode(rows.map((r) => r.code))
}
