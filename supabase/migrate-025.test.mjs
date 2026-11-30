// Test migrate-025 on PGlite: rejects booked into the Scrap Yard per grade (sqm), strip -> regrind -> RM, scrap sale.
import { PGlite } from '@electric-sql/pglite'
import { readFileSync, readdirSync } from 'node:fs'
import assert from 'node:assert/strict'

const dir = new URL('./', import.meta.url)
const db = new PGlite()
const run = async (f) => {
  try { await db.exec(readFileSync(new URL(f, dir), 'utf8')) } catch (e) { throw new Error(`${f}: ${e.message}`) }
}

await db.exec(`
  create role anon; create role authenticated;
  create schema auth; create table auth.users (id uuid primary key, last_sign_in_at timestamptz, encrypted_password text);
  create table auth.sessions (user_id uuid);
  create schema storage; create table storage.buckets (id text primary key, name text, public boolean);
  create table storage.objects (metadata jsonb);
`)
await run('schema.sql')
for (const f of readdirSync(dir).filter((f) => /^migrate-0(0[4-9]|1\d|2[0-4])\.sql$/.test(f)).sort()) await run(f)

const one = async (sql, p = []) => (await db.query(sql, p)).rows[0]
const all = async (sql, p = []) => (await db.query(sql, p)).rows

await db.exec(`
  insert into plants (code, name) values ('P1', 'Plant 1');
  insert into stores (plant_code, code, name, type) values
    ('P1', 'RM-1', 'Main RM', 'RM'), ('P1', 'L1', 'Line 1', 'WIP'), ('P1', 'FG1', 'FG Store', 'FG'), ('P1', 'SY', 'Scrap Yard', 'SCRAP');
  insert into materials (code, name, category, kind, uom) values ('REGRIND', 'LDPE recycled granule', 'RM', 'CORE', 'KG');
`)
const id = async (t, c) => (await one(`select id from ${t} where code = $1`, [c])).id
const [rm, line, yard, regrind, alu, core] = [await id('stores', 'RM-1'), await id('stores', 'L1'), await id('stores', 'SY'),
  await id('materials', 'REGRIND'), await id('materials', 'SCRAP-ALU'), await id('materials', 'SCRAP-CORE')]
const fg = (await one(`select fg_item_for('ALCLAD', 'AL4025', 'AL5022', 'Satvario', 'FRA2', 0.3, 1250, 2000, 4, false) id`)).id // 2.5 m2/pc
const dpr = async (items) => (await one(`select create_production($1::jsonb, $2::jsonb, '[]'::jsonb) no`, [
  JSON.stringify({ date: '2026-11-27', shift: 'DAY', line, by: 'Operator' }), JSON.stringify(items)])).no
const stock = async (store, mat) => Number((await one(`select coalesce(sum(qty), 0) q from stock_moves where store_id = $1 and material_id = $2`, [store, mat])).q)

// 1. A reject from before migrate-025 is booked once when it runs, and only once when it runs again.
await dpr([{ item: fg, good: 0, rejected: 2 }])
await run('migrate-025.sql')
const rej = await id('materials', 'REJ-AL4025')
assert.deepEqual(await one(`select category, uom from materials where id = $1`, [rej]), { category: 'SCRAP', uom: 'M2' })
assert.equal(await stock(yard, rej), 5, '2 pcs x 2.5 m2')
await run('migrate-025.sql')
assert.equal(await stock(yard, rej), 5, 'running again books nothing twice')

// 2. New line rejects (own size and cut size) and QC rejects go in by themselves.
const no = await dpr([{ item: fg, good: 10, rejected: 0 }, { item: fg, good: 0, rejected: 2, reject_width: 1250, reject_length: 800 }])
assert.equal(await stock(yard, rej), 7, '+ 2 x 1.25 x 0.8 = 2 m2')
const px = (await one(`select x.id from production_items x join productions p on p.id = x.production_id where p.dpr_no = $1 and x.good_qty = 10`, [no])).id
await db.query(`select qc_production($1::jsonb, 'QC')`, [JSON.stringify([{ id: px, pass: 7, b: 0, reject: 3, reason: 'Scratch' }])])
assert.equal(await stock(yard, rej), 14.5, '+ 3 x 2.5 m2 from QC')
assert.equal((await one(`select count(*) c from stock_moves where ref_type = 'REJECT' and ref_no = $1`, [no])).c, 2)

// 3. Strip 10 m2 into aluminium and plastic, as weighed.
const post = (type, head) => db.query(`select post_scrap_doc($1, $2::jsonb) no`, [type, JSON.stringify({ date: '2026-11-28', store: yard, by: 'Yard', ...head })])
const str = (await post('STRIP', { material: rej, qty: 10, outs: [{ material: alu, qty: 30, store: yard }, { material: core, qty: 25, store: yard }] })).rows[0].no
assert.match(str, /^STR-\d{4}-001$/)
assert.deepEqual([await stock(yard, rej), await stock(yard, alu), await stock(yard, core)], [4.5, 30, 25])
await assert.rejects(post('STRIP', { material: rej, qty: 5, outs: [{ material: alu, qty: 1, store: yard }] }), /Not enough REJ-AL4025/)
await assert.rejects(post('STRIP', { material: alu, qty: 5, outs: [{ material: core, qty: 1, store: yard }] }), /rejected panels/)

// 4. Regrind 20 kg plastic -> 19.5 kg into the RM store.
await post('REGRIND', { material: core, qty: 20, outs: [{ material: regrind, qty: 19.5, store: rm }] })
assert.deepEqual([await stock(yard, core), await stock(rm, regrind)], [5, 19.5])
await assert.rejects(post('REGRIND', { material: core, qty: 1, outs: [{ material: alu, qty: 1, store: rm }] }), /one raw material/)
await assert.rejects(post('REGRIND', { material: core, qty: 1, outs: [{ material: regrind, qty: 1, store: yard }] }), /RM store/)

// 5. Sell the aluminium.
const sale = (await post('SALE', { material: alu, qty: 30, buyer: 'Metal Co', rate: 4.25 })).rows[0].no
assert.equal(Number((await one(`select amount from scrap_docs where doc_no = $1`, [sale])).amount), 127.5)
assert.equal(await stock(yard, alu), 0)
await assert.rejects(post('SALE', { material: core, qty: 1, rate: 1 }), /buying/)

console.log('migrate-025 ok')
