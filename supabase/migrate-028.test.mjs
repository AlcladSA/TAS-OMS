// Test migrate-028 on PGlite: cut B-grade sheets to a smaller size; the offcut goes to the Scrap Yard as REJ-<grade>.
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
for (const f of readdirSync(dir).filter((f) => /^migrate-0(0[4-9]|1\d|2[0-8])\.sql$/.test(f) && f !== 'migrate-027.sql').sort()) await run(f)
await run('migrate-028.sql') // safe to run again

const one = async (sql, p = []) => (await db.query(sql, p)).rows[0]
await db.exec(`
  insert into plants (code, name) values ('P1', 'Plant 1');
  insert into stores (plant_code, code, name, type) values ('P1', 'FG1', 'FG Store', 'FG'), ('P1', 'SY', 'Scrap Yard', 'SCRAP');`)
const id = async (c) => (await one(`select id from stores where code = $1`, [c])).id
const [fg, yard] = [await id('FG1'), await id('SY')]
const B = (await one(`select fg_item_for('ALCLAD', 'AL4050', 'AL7001', 'Exotic Silver', 'FRA2', 0.45, 1250, 3600, 4, true) id`)).id // 4.5 m2
await db.query(`insert into fg_moves (move_date, store_id, fg_item_id, qty, ref_type, ref_no) values ('2026-11-29', $1, $2, 8, 'QC', 'DPR-1')`, [fg, B])
const stock = async (item) => Number((await one(`select coalesce(sum(qty), 0) q from fg_moves where store_id = $1 and fg_item_id = $2`, [fg, item])).q)
const cut = (h) => db.query(`select cut_fg($1::jsonb) no`, [JSON.stringify({ date: '2026-11-30', store: fg, item: B, by: 'Yard', ...h })])

// 2 sheets -> 4 A-grade pieces of 1250 x 1700 (2 x 4.5 - 4 x 2.125 = 0.5 m2 offcut).
const no = (await cut({ sheets: 2, width: 1250, length: 1700, pieces: 4, a_grade: true })).rows[0].no
assert.match(no, /^CUT-\d{4}-001$/)
const to = await one(`select f.id, f.code, f.b_grade from fg_cuts c join fg_items f on f.id = c.to_item_id where c.doc_no = $1`, [no])
assert.equal(to.b_grade, false)
assert.match(to.code, /1250\*1700/)
assert.deepEqual([await stock(B), await stock(to.id)], [6, 4])
const rej = await one(`select m.code, v.qty from stock_moves v join materials m on m.id = v.material_id where v.ref_no = $1`, [no])
assert.deepEqual([rej.code, Number(rej.qty)], ['REJ-AL4050', 0.5])
assert.equal(Number((await one(`select store_id from stock_moves where ref_no = $1`, [no])).store_id), yard)

// Still B-grade, exact fit: no offcut move.
const no2 = (await cut({ sheets: 1, width: 1250, length: 1800, pieces: 2 })).rows[0].no
assert.equal((await one(`select f.b_grade from fg_cuts c join fg_items f on f.id = c.to_item_id where c.doc_no = $1`, [no2])).b_grade, true)
assert.equal(Number((await one(`select count(*) c from stock_moves where ref_no = $1`, [no2])).c), 0)

// Refused: too many pieces, bigger than the sheet, more sheets than in stock, an A-grade source.
await assert.rejects(cut({ sheets: 1, width: 1250, length: 1800, pieces: 3 }), /need more than/)
await assert.rejects(cut({ sheets: 1, width: 1500, length: 1000, pieces: 1 }), /does not fit/)
await assert.rejects(cut({ sheets: 9, width: 1250, length: 1000, pieces: 1 }), /Not enough FG/)
await assert.rejects(cut({ item: to.id, sheets: 1, width: 1250, length: 800, pieces: 1 }), /Only B-grade/)
console.log('migrate-028 ok')
