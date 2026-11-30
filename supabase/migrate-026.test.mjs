// Test migrate-026 on PGlite: a B-grade order line points at the product's "-B" FG item, a normal line at the normal one.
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
for (const f of readdirSync(dir).filter((f) => /^migrate-0(0[4-9]|1\d|2[0-6])\.sql$/.test(f)).sort()) await run(f)
await run('migrate-026.sql') // safe to run again

const one = async (sql, p = []) => (await db.query(sql, p)).rows[0]
await db.exec(`insert into customers (code, name) values ('C1', 'Abdulla');
  insert into orders (customer_id, customer_name, status) values (1, 'Abdulla', 'APPROVED');`)
const A = `'ALUMAX', 'AL4045', 'AL7003', 'Champ Silver', 'NFR', 0.4, 1250, 3200, 4`
await db.exec(`insert into order_items (order_id, item_no, description, qty, m2, price, total, brand, grade, color_code, color_name, core, skin, width, length, thickness, b_grade) values
  (1, 1, 'A', 10, 1, 1, 1, ${A}, false), (1, 2, 'A B-grade', 8, 1, 1, 1, ${A}, true)`)
const item = async (n) => one(`select f.code, f.b_grade from order_items i join fg_items f on f.id = i.fg_item_id where i.item_no = $1`, [n])
assert.equal((await item(1)).b_grade, false)
assert.equal((await item(2)).b_grade, true)
assert.match((await item(2)).code, /-B$/)
assert.equal((await item(1)).code + '-B', (await item(2)).code)

// Ticking B-grade on an existing line moves it to the -B item.
await db.exec(`update order_items set b_grade = true where item_no = 1`)
assert.equal((await item(1)).b_grade, true)
console.log('migrate-026 ok')
