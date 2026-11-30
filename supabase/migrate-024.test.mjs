// Test migrate-024 on PGlite: one product per production order, P-date numbers, material per order on the line,
// QC reserving for the customer order.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'

const dir = new URL('./', import.meta.url)
const db = new PGlite()

await db.exec(`
  create role anon; create role authenticated;
  create schema auth; create table auth.users (id uuid primary key, last_sign_in_at timestamptz, encrypted_password text);
  create table auth.sessions (user_id uuid);
  create schema storage; create table storage.buckets (id text primary key, name text, public boolean);
  create table storage.objects (metadata jsonb);
`)
await db.exec(readFileSync(new URL('schema.sql', dir), 'utf8'))
for (const f of readdirSync(dir).filter((f) => /^migrate-0(0[4-9]|1\d|2[0-4])\.sql$/.test(f)).sort()) {
  try {
    await db.exec(readFileSync(new URL(f, dir), 'utf8'))
  } catch (e) {
    throw new Error(`${f}: ${e.message}`)
  }
}
await db.exec(readFileSync(new URL('migrate-024.sql', dir), 'utf8')) // safe to run again

const one = async (sql, p = []) => (await db.query(sql, p)).rows[0]
const all = async (sql, p = []) => (await db.query(sql, p)).rows

await db.exec(`
  insert into plants (code, name) values ('P1', 'Plant 1');
  insert into stores (plant_code, code, name, type) values ('P1', 'RM-1', 'Main RM', 'RM'), ('P1', 'L1', 'Line 1', 'WIP'), ('P1', 'FG1', 'FG Store', 'FG');
  insert into materials (code, name, category, uom) values ('COIL', 'Coil', 'RM', 'KG'), ('GRAN', 'Granule', 'RM', 'KG');
  insert into customers (code, name) values ('C1', 'Abdulla'), ('C2', 'Warehouse');
`)
const id = async (t, c) => (await one(`select id from ${t} where code = $1`, [c])).id
const [rmStore, line, coil, gran] = [await id('stores', 'RM-1'), await id('stores', 'L1'), await id('materials', 'COIL'), await id('materials', 'GRAN')]
await db.query(`insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name) values
  ('2026-11-29', $1, $2, 1000, 'OPENING', 'INIT', 'A'), ('2026-11-29', $1, $3, 500, 'OPENING', 'INIT', 'A')`, [rmStore, coil, gran])

const fgA = (await one(`select fg_item_for('ALUMAX', 'AL4045', 'AL7003', 'Champ Silver', 'FRB1', 0.4, 1250, 3700, 4, false) id`)).id
const fgB = (await one(`select fg_item_for('ALUMAX', 'AL4045', 'AL3021', 'Black', 'NFR', 0.4, 1250, 5600, 4, false) id`)).id
await db.query(`insert into orders (customer_id, customer_name, status) values (1, 'Abdulla', 'APPROVED'), (2, 'Warehouse', 'APPROVED')`)
// order_items.fg_item_id is set by a trigger from the line's attributes (migrate-017).
const A = `'ALUMAX', 'AL4045', 'AL7003', 'Champ Silver', 'FRB1', 0.4, 1250, 3700, 4`
const B = `'ALUMAX', 'AL4045', 'AL3021', 'Black', 'NFR', 0.4, 1250, 5600, 4`
await db.exec(`insert into order_items (order_id, item_no, description, qty, m2, price, total, brand, grade, color_code, color_name, core, skin, width, length, thickness) values
  (1, 1, 'A', 42, 1, 1, 1, ${A}), (2, 1, 'A', 18, 1, 1, 1, ${A}), (2, 2, 'B', 20, 1, 1, 1, ${B})`)
const oi = await all(`select id, order_id, fg_item_id from order_items order by id`)
assert.deepEqual(oi.map((r) => r.fg_item_id), [fgA, fgA, fgB])

const plan = (date, lines) => db.query(`select create_plan($1::jsonb, $2::jsonb) no`, [JSON.stringify({ date, shift: 'DAY', line, notes: 'n', by: 'Planner' }), JSON.stringify(lines)])
const pid = async (no) => (await one(`select id from production_plans where plan_no = $1`, [no])).id

// 1. One product per production order, one line per customer order (+ one for stock), P-date numbers.
const no1 = (await plan('2026-11-29', [
  { item: fgA, qty: 42, order_item: oi[0].id, remark: 'ECO' }, { item: fgA, qty: 18, order_item: oi[1].id }, { item: fgA, qty: 5 },
])).rows[0].no
assert.equal(no1, 'P20261129-001')
assert.equal((await one(`select fg_item_id from production_plans where plan_no = $1`, [no1])).fg_item_id, fgA)
const lines1 = await all(`select qty, order_id, remark from plan_items where plan_id = $1 order by id`, [await pid(no1)])
assert.deepEqual(lines1.map((l) => [Number(l.qty), l.order_id, l.remark]), [[42, oi[0].order_id, 'ECO'], [18, oi[1].order_id, null], [5, null, null]])
assert.equal((await plan('2026-11-29', [{ item: fgB, qty: 20, order_item: oi[2].id }])).rows[0].no, 'P20261129-002')
assert.equal((await plan('2026-11-30', [{ item: fgB, qty: 1 }])).rows[0].no, 'P20261130-001')

// Two products in one order, a line for another product, or 0 pieces: refused, nothing saved.
const n0 = Number((await one(`select count(*) c from production_plans`)).c)
await assert.rejects(plan('2026-11-29', [{ item: fgA, qty: 1 }, { item: fgB, qty: 1 }]), /one product/)
await assert.rejects(plan('2026-11-29', [{ item: fgB, qty: 1, order_item: oi[0].id }]), /does not match/)
await assert.rejects(plan('2026-11-29', [{ item: fgA, qty: 0 }]), /above 0/)
assert.equal(Number((await one(`select count(*) c from production_plans`)).c), n0)

// 2. Material per order on the line: order 1 gets 100 coil; order 2 (same line) needs 80 coil and must get all 80,
//    not count order 1's 100 as already there.
const p1 = await pid(no1)
const p2 = await pid('P20261129-002')
assert.match((await one(`select auto_issue_plan($1, $2::jsonb, 'Store') no`, [p1, JSON.stringify([{ material: coil, qty: 100 }])])).no, /ISS/)
assert.match((await one(`select auto_issue_plan($1, $2::jsonb, 'Store') no`, [p2, JSON.stringify([{ material: coil, qty: 80 }, { material: gran, qty: 50 }])])).no, /ISS/)
const lineCoil = async () => Number((await one(`select sum(qty) q from stock_moves where store_id = $1 and material_id = $2`, [line, coil])).q)
assert.equal(await lineCoil(), 180, '100 for order 1 + 80 for order 2')
const pos2 = await one(`select * from plan_rm_position($1) where material_id = $2`, [p2, coil])
assert.deepEqual([pos2.issued, pos2.used, pos2.line_stock, pos2.held_by_others].map(Number), [80, 0, 180, 100])
// Asking again for the same order moves nothing more.
assert.equal((await one(`select auto_issue_plan($1, $2::jsonb, 'Store') no`, [p2, JSON.stringify([{ material: coil, qty: 80 }])])).no, 'ALREADY_STOCKED')
// More than the RM store holds: refused, nothing moves.
await assert.rejects(db.query(`select auto_issue_plan($1, $2::jsonb, 'Store')`, [p2, JSON.stringify([{ material: gran, qty: 9999 }])]))
assert.equal(await lineCoil(), 180)

// 3. QC: pass pieces of order 1's line for Q(order 2) are reserved for that order, not the older one.
const line2 = (await one(`select id from plan_items where plan_id = $1 order by id offset 1 limit 1`, [p1])).id // A for order 2
const dpr = (await one(`select create_production($1::jsonb, $2::jsonb, '[]'::jsonb) no`, [
  JSON.stringify({ date: '2026-11-29', shift: 'DAY', line, plan: p1, by: 'Incharge' }), JSON.stringify([{ item: fgA, plan_item: line2, good: 10 }]),
])).no
const px = (await one(`select x.id from production_items x join productions p on p.id = x.production_id where p.dpr_no = $1`, [dpr])).id
await db.query(`select qc_production($1::jsonb, 'QC')`, [JSON.stringify([{ id: px, pass: 9, b: 0, reject: 1, reason: 'Scratch' }])])
const ready = await all(`select ready_qty from order_items order by id`)
assert.equal(Number(ready[1].ready_qty), 9, 'reserved for the order it was made for')
assert.equal(Number(ready[0].ready_qty || 0), 0, 'not the older order of the same product')

// 4. Cancelled is a status now.
await db.query(`update production_plans set status = 'CANCELLED', close_reason = 'Customer changed' where id = $1`, [await pid('P20261130-001')])
await assert.rejects(db.query(`update production_plans set status = 'PAUSED' where id = $1`, [p1]))

const g = await one(`select has_function_privilege('anon', 'create_plan(jsonb,jsonb)', 'execute') a, has_function_privilege('anon', 'plan_rm_position(bigint)', 'execute') b`)
assert.equal(g.a, false)
assert.equal(g.b, false)

console.log('migrate-024: all tests passed successfully!')
