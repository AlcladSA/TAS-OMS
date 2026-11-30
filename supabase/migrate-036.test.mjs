// Test migrate-036 on PGlite: Issue RM with chosen batches (single batch, split batches, FIFO fallback, and validation).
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
for (const f of readdirSync(dir).filter((f) => /^migrate-0(0[4-9]|[123]\d)\.sql$/.test(f)).sort()) {
  try {
    await db.exec(readFileSync(new URL(f, dir), 'utf8'))
  } catch (e) {
    throw new Error(`${f}: ${e.message}`)
  }
}
await db.exec(readFileSync(new URL('migrate-036.sql', dir), 'utf8'))

const one = async (sql, p = []) => (await db.query(sql, p)).rows[0]
const all = async (sql, p = []) => (await db.query(sql, p)).rows

await db.exec(`
  insert into plants (code, name) values ('P1', 'Plant 1');
  insert into stores (plant_code, code, name, type) values ('P1', 'RM-1', 'Main RM', 'RM'), ('P1', 'L1', 'Line 1', 'WIP'), ('P1', 'FG1', 'FG Store', 'FG');
  insert into materials (code, name, category, uom) values ('COIL', 'Coil', 'RM', 'KG'), ('GRAN', 'Granule', 'RM', 'KG');
`)
const id = async (t, c) => (await one(`select id from ${t} where code = $1`, [c])).id
const [rmStore, line, coil, gran] = [await id('stores', 'RM-1'), await id('stores', 'L1'), await id('materials', 'COIL'), await id('materials', 'GRAN')]

// Two batches of Coil (B-OLD 100 kg, B-NEW 100 kg) and two batches of Granule (G-1 40 kg, G-2 80 kg)
await db.query(`insert into stock_moves (move_date, store_id, material_id, qty, ref_type, ref_no, by_name, batch_no) values
  ('2026-11-20', $1, $2, 100, 'GRN', 'GRN-1', 'A', 'B-OLD'),
  ('2026-11-25', $1, $2, 100, 'GRN', 'GRN-2', 'A', 'B-NEW'),
  ('2026-11-20', $1, $3, 40, 'GRN', 'GRN-1', 'A', 'G-1'),
  ('2026-11-25', $1, $3, 80, 'GRN', 'GRN-2', 'A', 'G-2')`, [rmStore, coil, gran])

const fg = (await one(`select fg_item_for('ALUMAX', 'AL4045', 'AL7003', 'Champ Silver', 'FRB1', 0.4, 1250, 3700, 4, false) id`)).id
const planNo = (await one(`select create_plan($1::jsonb, $2::jsonb) no`, [
  JSON.stringify({ date: '2026-11-30', shift: 'DAY', line, notes: '', by: 'Planner' }),
  JSON.stringify([{ item: fg, qty: 20 }]),
])).no
const planId = (await one(`select id from production_plans where plan_no = $1`, [planNo])).id

// 1. Issue Coil specifically from B-NEW (60 kg) while Granule uses default FIFO (G-1 40 kg + G-2 10 kg = 50 kg).
const issNo = (await one(`select auto_issue_plan_batches($1, $2::jsonb, 'Store') no`, [
  planId,
  JSON.stringify([
    { material: coil, qty: 60, batches: [{ batch_no: 'b-new', qty: 60 }] },
    { material: gran, qty: 50 },
  ]),
])).no
assert.match(issNo, /^ISS/)

const lineBatches = async (mat) => all(`select batch_no, qty::numeric from batch_stock where store_id = $1 and material_id = $2 order by batch_no`, [line, mat])
const rmBatches = async (mat) => all(`select batch_no, qty::numeric from batch_stock where store_id = $1 and material_id = $2 order by batch_no`, [rmStore, mat])

assert.deepEqual((await lineBatches(coil)).map((r) => [r.batch_no, Number(r.qty)]), [['B-NEW', 60]])
assert.deepEqual((await rmBatches(coil)).map((r) => [r.batch_no, Number(r.qty)]), [['B-NEW', 40], ['B-OLD', 100]])
assert.deepEqual((await lineBatches(gran)).map((r) => [r.batch_no, Number(r.qty)]), [['G-1', 40], ['G-2', 10]])
assert.deepEqual((await rmBatches(gran)).map((r) => [r.batch_no, Number(r.qty)]), [['G-2', 70]])

// 2. Wrong batch sum or more than batch stock holds: refused atomically.
const planNo2 = (await one(`select create_plan($1::jsonb, $2::jsonb) no`, [
  JSON.stringify({ date: '2026-11-30', shift: 'NIGHT', line, notes: '', by: 'Planner' }),
  JSON.stringify([{ item: fg, qty: 10 }]),
])).no
const planId2 = (await one(`select id from production_plans where plan_no = $1`, [planNo2])).id

await assert.rejects(
  db.query(`select auto_issue_plan_batches($1, $2::jsonb, 'Store')`, [
    planId2, JSON.stringify([{ material: coil, qty: 50, batches: [{ batch_no: 'B-OLD', qty: 40 }] }]),
  ]),
  /must add up/,
)
await assert.rejects(
  db.query(`select auto_issue_plan_batches($1, $2::jsonb, 'Store')`, [
    planId2, JSON.stringify([{ material: coil, qty: 50, batches: [{ batch_no: 'B-NEW', qty: 50 }] }]),
  ]),
  /has only 40 left/,
)

// 3. Split across B-NEW (20 kg) + B-OLD (30 kg) = 50 kg works cleanly.
await one(`select auto_issue_plan_batches($1, $2::jsonb, 'Store') no`, [
  planId2,
  JSON.stringify([{ material: coil, qty: 50, batches: [{ batch_no: 'B-NEW', qty: 20 }, { batch_no: 'B-OLD', qty: 30 }] }]),
])
assert.deepEqual((await rmBatches(coil)).map((r) => [r.batch_no, Number(r.qty)]), [['B-NEW', 20], ['B-OLD', 70]])

// 4. Permissions stay locked down for anon.
const g = await one(`select has_function_privilege('anon', 'auto_issue_plan_batches(bigint,jsonb,text)', 'execute') a`)
assert.equal(g.a, false)

console.log('migrate-036: all tests passed successfully!')
