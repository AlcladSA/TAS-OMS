'use server'
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { db, go, logEvent, requireRole } from '@/lib/server'
import { invError, invMasters } from '@/lib/inventory'
import { parseCSV } from '@/lib/csv'
import { SCRAP_TYPES, calcDprBOM, normalizeCore, standardFor } from '@/lib/bom'
import { listCoreSettings } from '@/lib/bom-server'
import { plural, qty as fmt, parseQcLines, today } from '@/lib/tas'

// Phase 2 (FG side): admin and manager. Form actions return { error } so typed values stay; the rest redirect.
const str = (fd, k) => String(fd.get(k) || '').trim()
const num = (v) => (String(v ?? '').trim() === '' ? NaN : Number(v))
const dateOf = (fd) => {
  const d = str(fd, 'date') || today()
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null
}
const done = (path, msg) => redirect(`${path}${path.includes('?') ? '&' : '?'}ok=${encodeURIComponent(msg)}`)
const err = (e) => ({ error: invError(e).replace('migrate-015', 'migrate-017') })

// Planning board: one production order per product, sharing date + shift + line when clubbed from To make.
export async function createPlan(_prev, fd) {
  const me = await requireRole('manager')
  const date = dateOf(fd)
  if (!date) return { error: 'Pick the plan date.' }
  const lineId = Number(str(fd, 'line'))
  if (!lineId) return { error: 'Pick the production line.' }
  // row = one line per customer order (item_ / oi_ / qty_ / remark_<row>) or "stock_<id>".
  const rawRows = fd.getAll('row').map((k) => ({
    rawQty: String(fd.get(`qty_${k}`) ?? '').trim(),
    item: Number(fd.get(`item_${k}`)),
    qty: num(fd.get(`qty_${k}`)),
    order_item: Number(fd.get(`oi_${k}`)) || null,
    remark: str(fd, `remark_${k}`).slice(0, 60),
  })).filter((l) => l.rawQty !== '' && l.qty !== 0)
  if (rawRows.some((l) => !l.item || !(l.qty > 0) || !Number.isInteger(l.qty))) {
    return { error: 'Pieces must be whole numbers above 0.' }
  }
  const lines = rawRows.map(({ rawQty: _, ...l }) => l)
  if (!lines.length) return { error: 'Enter the pieces to make on at least one line.' }

  const { data: wipLine } = await db().from('stores').select('id, type').eq('id', lineId).maybeSingle()
  if (wipLine?.type !== 'WIP') return { error: 'Pick a production line (a WIP store).' }

  // Group lines by fg_item_id: migrate-024 keeps one production order per product, sharing the same date/shift/line.
  const groups = new Map()
  for (const l of lines) {
    if (!groups.has(l.item)) groups.set(l.item, [])
    groups.get(l.item).push(l)
  }

  const head = { date, shift: str(fd, 'shift'), line: String(lineId), notes: str(fd, 'notes'), by: me.full_name }
  const created = []
  for (const itemLines of groups.values()) {
    const { data: no, error } = await db().rpc('create_plan', { p_head: head, p_lines: itemLines })
    if (error) {
      const msg = err(error).error
      return { error: created.length ? `Created ${created.join(', ')}, then stopped: ${msg}` : msg }
    }
    created.push(no)
    await logEvent(null, me, 'Production order created', `${no} · ${plural(itemLines.length, 'line')} · ${fmt(itemLines.reduce((n, l) => n + l.qty, 0))} pcs`)
  }

  revalidatePath('/', 'layout')
  // Stay on To make, so the planner can work down the list; the new order(s) wait for RM on Production orders.
  const back = str(fd, 'back').startsWith('/production') ? str(fd, 'back') : '/production?view=need'
  const msg = created.length === 1
    ? `${created[0]} created · it is waiting on Issue RM.`
    : `Production plan created (${created.join(', ')}) · waiting on Issue RM.`
  done(back, msg)
}

// Production entry: rows item / plan_item / good_<i> / rejected_<i> / reason_<i>; RM consumption = system + actual + reason.
export async function createProduction(_prev, fd) {
  const me = await requireRole('plant') // shift incharge (manager and admin pass too)
  const date = dateOf(fd)
  if (!date || date > today()) return { error: 'Pick the production date, not in the future.' }
  if (!str(fd, 'line')) return { error: 'Pick the production line.' }
  const keys = fd.getAll('row')
  // other_size_<i>: rejected pieces of the row's product cut to another size (reject_width / reject_length, mm), no good pieces.
  const items = keys.map((k) => {
    const other = fd.get(`other_size_${k}`) === '1'
    return {
      item: Number(fd.get(`item_${k}`)) || null, plan_item: str(fd, `plan_item_${k}`), good: other ? 0 : num(fd.get(`good_${k}`) || 0),
      rejected: num(fd.get(`rejected_${k}`) || 0), reason: str(fd, `reason_${k}`),
      ...(other && { reject_width: num(fd.get(`reject_width_${k}`)), reject_length: num(fd.get(`reject_length_${k}`)) }),
    }
  }).filter((r) => r.item && (r.good || r.rejected))
  for (const r of items) {
    if (!(r.good >= 0 && r.rejected >= 0) || !Number.isInteger(r.good) || !Number.isInteger(r.rejected)) return { error: 'Pieces must be whole numbers, 0 or more.' }
    if (r.rejected > 0 && !r.reason) return { error: 'Give the reason on every row with rejected pieces.' }
  }
  if (!items.length) return { error: 'Enter the good or rejected pieces of at least one item.' }

  // RM consumption. The system figures are worked out again here from the pieces, the standard BOM and
  // the saved core settings, so the form can only send the actual figures, the material picked and the reasons.
  const { data: specs, error: specErr } = await db().from('fg_items')
    .select('id, code, brand, grade, width, length, thickness, skin, core, color_code, color_name').in('id', items.map((r) => r.item))
  if (specErr) return err(specErr)
  // Rejects of another size are cut from the product's own run: no wider than it, and a real size.
  for (const r of items.filter((x) => 'reject_width' in x)) {
    const f = specs.find((x) => x.id === r.item) || {}
    if (!(r.reject_width > 0 && r.reject_length > 0) || r.reject_length > 10000) return { error: `Give the width and length (mm) of the rejected pieces of ${f.code}.` }
    if (f.width && r.reject_width > Number(f.width)) return { error: `Rejected pieces of ${f.code} can't be wider than the product (${f.width} mm).` }
  }
  const { settings } = await listCoreSettings()
  const sys = calcDprBOM(items.map((r) => ({
    fg_item: specs.find((f) => f.id === r.item) || {}, good_qty: r.good, rejected_qty: r.rejected, reject_width: r.reject_width, reject_length: r.reject_length,
  })), settings, [])
  if (sys.missingCores.length) return { error: `No BOM settings for core type ${sys.missingCores.join(', ')}. Add it on the BOM page first.` }
  // The settings each row was worked out with, so later edits to a density or scrap % don't rewrite history.
  // Products in the standard BOM don't use the core settings; they are listed under STANDARD instead.
  const std = [...new Set(specs.map((f) => standardFor(f)).filter(Boolean).map((s) => `${s.grade}${s.core === 'FRB1' ? '-FRB1' : ''}`))]
  const cores = new Set(specs.filter((f) => !standardFor(f)).map((f) => normalizeCore(f.core)))
  const snapshot = Object.fromEntries(settings.filter((c) => cores.has(c.core_type))
    .map((c) => [c.core_type, { density: c.density, scrap_pct: c.scrap_pct, adh_rate_per_m2: c.adh_rate_per_m2, mask_rate_per_m2: c.mask_rate_per_m2, bottom_skin_mode: c.bottom_skin_mode }]))
  if (std.length) snapshot.STANDARD = { source: 'All_Finished_Goods_BOM.xlsx (31 Oct 2026)', grades: std }

  const cKeys = fd.getAll('consumption_row')
  const removed = new Set(fd.getAll('removed_consumption_row'))
  const sent = new Set(cKeys)
  if (sys.some((r) => !sent.has(r.key) && !removed.has(r.key))) return { error: 'The material list is out of date. Change any piece count to refresh it, then save again.' }
  const consumption = []
  for (const k of cKeys) {
    const s0 = sys.find((r) => r.key === k) // undefined = an extra material added by hand
    const c = {
      layer_type: s0?.layer_type || 'OTHER',
      material_id: Number(fd.get(`c_material_${k}`)) || null,
      suggested_mat_id: s0 ? Number(fd.get(`c_suggested_${k}`)) || null : null,
      system_qty: s0?.system_qty || 0,
      actual_qty: num(fd.get(`c_actual_${k}`) || 0),
      uom: s0?.uom || str(fd, `c_uom_${k}`) || 'KG',
      reason: str(fd, `c_reason_${k}`),
      settings_snapshot: snapshot,
      // The coil / core batch on the machine (migrate-034); blank = oldest first.
      batch_no: str(fd, `c_batch_${k}`).toUpperCase(),
    }
    const label = s0?.layer_name || 'the extra material line'
    if (c.system_qty > 0 && !str(fd, `c_actual_${k}`)) return { error: `Type the actual used on ${label}, or press Same as BOM.` }
    if (!(c.actual_qty >= 0)) return { error: `Actual used on ${label} must be 0 or more.` }
    if (!c.system_qty && !c.actual_qty) continue
    if (!c.material_id) return { error: `Pick the material for ${label}.` }
    const diffPct = c.system_qty > 0 ? Math.abs(c.actual_qty - c.system_qty) / c.system_qty * 100 : 100
    if (diffPct > 5 && !c.reason) {
      return { error: c.system_qty > 0 ? `Give the reason on ${label}: actual is ${diffPct.toFixed(1)}% off the BOM.` : 'Give the reason for each extra material line.' }
    }
    consumption.push(c)
  }

  // Fallback to legacy usage if consumption not provided
  const usage = fd.getAll('material').map((m, i) => ({ material: Number(m), qty: num(fd.getAll('qty')[i]) })).filter((u) => u.material)
  if (usage.some((u) => !(u.qty > 0))) {
    return { error: 'RM used must be above 0 on every material line (remove empty lines).' }
  }

  // Scrap weighed off the line (KG), kept apart from extra RM use. Expected figures come from the BOM worked out
  // here, not from the form. Lines without a weight are skipped.
  const wastage = []
  for (const k of fd.getAll('w_row')) {
    const raw = str(fd, `w_actual_${k}`)
    if (!raw) continue
    const type = SCRAP_TYPES[str(fd, `w_type_${k}`)] ? str(fd, `w_type_${k}`) : 'OTHER'
    const label = SCRAP_TYPES[type].label
    const actual = num(raw)
    if (!(actual > 0)) return { error: `${label}: the weight must be above 0 kg, or leave it empty.` }
    const material = Number(fd.get(`w_material_${k}`)) || null
    if (!material) return { error: `${label}: pick the scrap material.` }
    wastage.push({
      scrap_type: type, material_id: material, actual_kg: actual, note: str(fd, `w_note_${k}`),
      expected_kg: sys.scrap.find((s) => s.scrap_type === type)?.expected_kg || 0,
    })
  }

  // Any shortfall on the line is issued from the plant's RM store inside create_production (migrate-020),
  // in the same transaction: if the entry fails, the issue is undone too. Scrap and reject sizes need migrate-022;
  // without them the 4-argument call is kept, so entries still save on a database that hasn't run it yet.
  const needs022 = wastage.length > 0 || items.some((r) => 'reject_width' in r)
  const { data: no, error } = await db().rpc('create_production', {
    p_head: { date, shift: str(fd, 'shift'), line: str(fd, 'line'), plan: str(fd, 'plan'), operator: str(fd, 'operator'), notes: str(fd, 'notes'), by: me.full_name },
    p_items: items,
    p_usage: usage,
    p_consumption: consumption,
    ...(needs022 && { p_wastage: wastage }),
  })
  if (error && needs022 && /Could not find the function|does not exist/.test(error.message)) {
    return { error: 'Run migrate-022.sql in Supabase first: scrap and rejects of another size need it.' }
  }
  if (error) return err(error)
  const { data: p } = await db().from('productions').select('id').eq('dpr_no', no).single()
  const { data: autoIss } = await db().from('transfers').select('doc_no').eq('notes', `Auto-issued for DPR ${no}`).maybeSingle()
  if (autoIss) await logEvent(null, me, 'Material auto-issued', `${autoIss.doc_no} · issued to the line for ${no}`)
  const good = items.reduce((n, r) => n + r.good, 0)
  const scrapKg = wastage.reduce((n, w) => n + w.actual_kg, 0)
  await logEvent(null, me, 'Production entered', `${no} · ${fmt(good)} good, ${fmt(items.reduce((n, r) => n + r.rejected, 0))} rejected pcs${scrapKg ? ` · ${fmt(scrapKg)} kg scrap to the Scrap store` : ''}`)
  if (str(fd, 'back').startsWith('/production/dpr')) done(str(fd, 'back'), `${no} saved · ${fmt(good)} good pcs now wait on QC.`)
  done(`/production/dpr?view=${p.id}`, `${no} saved. The good pieces now wait for QC.`)
}

// FG QC rows: row = production_items id; pass_ / b_ / reject_ / reason_. Rows left blank are skipped.
// only_row: when saving a single row from its own Save button, ignore other rows in the form.
export async function qcProduction(_prev, fd) {
  const me = await requireRole('plant') // QC on the floor (manager and admin pass too)
  const { lines, error: parseErr } = parseQcLines(fd)
  if (parseErr) return { error: parseErr }
  if (lines.some((l) => l.b > 0 && !l.reason)) return { error: 'Give the reason for the B-grade pieces.' }
  // Cut the B-grade sheets to another size right after QC (check pop-up, one lot). Checked here first so the cut
  // rarely fails after QC is saved; cut_fg checks it all again.
  let cut = null
  if (str(fd, 'cut') === '1' && lines.length === 1 && lines[0].b > 0) {
    const { data: src } = await db().from('production_items')
      .select('f:fg_items(brand, grade, color_code, color_name, core, skin, width, length, thickness), p:productions(line:stores(plant_code))').eq('id', lines[0].id).maybeSingle()
    const f = src?.f
    const sheets = str(fd, 'cut_sheets') === '' ? lines[0].b : num(str(fd, 'cut_sheets'))
    cut = { sheets, pieces: num(str(fd, 'cut_pieces')), width: num(str(fd, 'cut_width')), length: num(str(fd, 'cut_length')), a_grade: str(fd, 'cut_result') !== 'B' }
    if (!f) return { error: 'That lot no longer exists. Reload and try again.' }
    if (!(Number.isInteger(sheets) && sheets > 0 && sheets <= lines[0].b)) return { error: `Sheets to cut: a whole number up to ${fmt(lines[0].b)}.` }
    if (!(Number.isInteger(cut.pieces) && cut.pieces > 0)) return { error: 'Pieces made must be a whole number above 0.' }
    if (!(cut.width > 0 && cut.length > 0)) return { error: 'Type the new width and length.' }
    if (cut.width > f.width || cut.length > f.length) return { error: `A ${cut.width} × ${cut.length} piece doesn't fit in a ${f.width} × ${f.length} sheet.` }
    if (cut.pieces * cut.width * cut.length > sheets * f.width * f.length + 500) return { error: `${cut.pieces} pieces need more than ${sheets} sheet(s).` }
    if (!cut.a_grade && cut.width === Number(f.width) && cut.length === Number(f.length)) return { error: 'Same size and still B-grade: nothing to cut.' }
    cut.f = f
    cut.plant = src.p?.line?.plant_code
  }
  // The FM/09 final tests from the check pop-up (migrate-035): saved for the DPR, replacing earlier ones.
  if (str(fd, 'final_results')) {
    let results = {}
    try { results = JSON.parse(str(fd, 'final_results')) } catch { return { error: 'The final tests could not be read. Reload and try again.' } }
    results = Object.fromEntries(Object.entries(results).filter(([, v]) => v !== '' && v != null))
    const pid = Number(str(fd, 'production'))
    if (pid && Object.keys(results).length) {
      await db().from('dpr_inspections').delete().eq('production_id', pid).eq('kind', 'FINAL')
      const { error: fe } = await db().from('dpr_inspections').insert({ production_id: pid, kind: 'FINAL', results, by_name: me.full_name })
      if (fe) return { error: /dpr_inspections|does not exist/.test(fe.message) ? 'Run migrate-035.sql in Supabase first.' : fe.message }
    }
  }
  // The customer order lines these pieces were made for: ready pieces before QC, to say what became ready to ship.
  const { data: made } = await db().from('production_items').select('pl:plan_items(order_item_id)').in('id', lines.map((l) => l.id))
  const oiIds = [...new Set((made || []).map((m) => m.pl?.order_item_id).filter(Boolean))]
  const readyNow = async () => (oiIds.length ? (await db().from('order_items').select('id, ready_qty, o:orders(quote_no)').in('id', oiIds)).data || [] : [])
  const before = Object.fromEntries((await readyNow()).map((r) => [r.id, Number(r.ready_qty) || 0]))
  const { error } = await db().rpc('qc_production', { p_lines: lines, p_by: me.full_name })
  if (error) return err(error)
  const ready = {}
  for (const r of await readyNow()) {
    const add = (Number(r.ready_qty) || 0) - (before[r.id] || 0)
    if (add > 0) ready[r.o?.quote_no] = (ready[r.o?.quote_no] || 0) + add
  }
  const readyText = Object.entries(ready).map(([q, n]) => `${fmt(n)} pcs for ${q}`).join(', ')
  const t = (k) => fmt(lines.reduce((n, l) => n + l[k], 0))
  await logEvent(null, me, 'FG QC done', `${plural(lines.length, 'row')} · ${t('pass')} pass, ${t('b')} B-grade, ${t('reject')} rejected`)
  const back = /^\/production\/(order\/|qc)/.test(str(fd, 'back')) ? str(fd, 'back') : '/production/qc'
  let cutText = ''
  if (cut) {
    // The B-grade item QC just booked into the plant's first FG store (as qc_production does).
    const { f } = cut
    const [{ data: item, error: ie }, { data: store }] = await Promise.all([
      db().rpc('fg_item_for', { p_brand: f.brand, p_grade: f.grade, p_color: f.color_code, p_color_name: f.color_name, p_core: f.core, p_skin: f.skin, p_width: f.width, p_length: f.length, p_thickness: f.thickness, p_b: true }),
      db().from('stores').select('id').eq('plant_code', cut.plant).eq('type', 'FG').order('id').limit(1).maybeSingle(),
    ])
    const { data: no, error: ce } = ie || !store ? { error: ie || { message: 'no FG store found' } }
      : await db().rpc('cut_fg', { p_head: { date: today(), store: store.id, item, sheets: cut.sheets, pieces: cut.pieces, width: cut.width, length: cut.length, a_grade: cut.a_grade, note: 'Cut at FG QC', by: me.full_name } })
    if (ce) go(back, 'error', `QC saved, but the cut was not: ${ce.message}. Cut it from FG stock → Cut B-grade.`)
    await logEvent(null, me, 'B-grade cut to size', `${no} · ${cut.sheets} sheet(s) → ${cut.pieces} pcs ${cut.width} x ${cut.length} (${cut.a_grade ? 'A' : 'B'}-grade), at QC`)
    cutText = ` ${no}: ${fmt(cut.sheets)} B-grade cut into ${fmt(cut.pieces)} pcs ${cut.width} × ${cut.length} (${cut.a_grade ? 'A' : 'B'}-grade).`
  }
  done(back, `QC saved: ${t('pass')} pcs into FG stock${lines.some((l) => l.b) ? `, ${t('b')} as B-grade` : ''}.${cutText}${readyText ? ` Ready to ship: ${readyText}.` : ''}`)
}

// FG adjustment, inward, or outward (stock count / manual movement), from LinesForm: material = FG item id, qty = pieces.
export async function postFgAdjustment(_prev, fd) {
  const me = await requireRole('manager')
  const date = dateOf(fd)
  if (!date || date > today()) return { error: 'Pick the date, not in the future.' }
  const dir = str(fd, 'dir') // 'in' | 'out' | '' (signed adjustment)
  const store = Number(str(fd, 'store'))
  const reason = str(fd, 'reason')
  if (!store) return { error: 'Pick the FG store.' }
  if (!reason) return { error: 'Give the reason.' }
  const items = fd.getAll('material')
  const rawQtys = fd.getAll('qty').map(num)
  if (dir === 'in' || dir === 'out') {
    if (rawQtys.some((q) => !(q > 0) || !Number.isInteger(q))) return { error: 'Pieces must be whole numbers above 0.' }
  } else if (rawQtys.some((q) => !q || !Number.isInteger(q))) {
    return { error: 'Pieces must be whole numbers other than 0.' }
  }
  const qtys = dir === 'out' ? rawQtys.map((q) => -q) : rawQtys
  const { data: no, error } = await db().rpc('post_fg_adjustment', {
    p_type: 'ADJUST', p_date: date, p_by: me.full_name, p_lines: items.map((item, i) => ({ store, item: Number(item), qty: qtys[i], note: reason })),
  })
  if (error) return err(error)
  const verb = dir === 'in' ? 'FG inward recorded' : dir === 'out' ? 'FG outward recorded' : 'FG stock adjusted'
  await logEvent(null, me, verb, `${no} · ${plural(items.length, 'line')} · ${reason}`)
  const rawBack = str(fd, 'back')
  const back = /^\/production\/fg(\/moves(\?[\w=&%-]*)?)?$/.test(rawBack) ? rawBack : '/production/fg'
  done(back, `${no} posted.`)
}

// FG opening stock from Excel (CSV): store_code, brand, grade, color_code, color_name, core, skin, width, length,
// thickness, pcs, and an optional batch column. Items are found or made from the attributes, as for order lines.
// Once per store + item + batch.
const FG_COLS = ['store_code', 'brand', 'grade', 'color_code', 'color_name', 'core', 'skin', 'width', 'length', 'thickness', 'pcs']
export async function importFgOpening(fd) {
  const me = await requireRole('manager')
  const P = '/production/fg'
  const date = dateOf(fd)
  if (!date || date > today()) go(P, 'error', 'Pick the opening date, not in the future.')
  const file = fd.get('file')
  if (!file?.size) go(P, 'error', 'Choose a CSV file first.')
  const rows = parseCSV(await file.text())
  if (!rows.length) go(P, 'error', 'That file has no rows under the header.')
  const missing = FG_COLS.filter((h) => !(h in rows[0]))
  if (missing.length) go(P, 'error', `Missing columns: ${missing.join(', ')}.`)
  const { stores } = await invMasters()
  const fg = Object.fromEntries(stores.filter((s) => s.type === 'FG').map((s) => [s.code.toUpperCase(), s.id]))
  const n = (v) => (v === '' ? null : Number(String(v).replace(/,/g, '')))
  const lines = []
  for (const [i, r] of rows.entries()) {
    const rawPcs = String(r.pcs || '').trim().replace(/,/g, '')
    if (!rawPcs || rawPcs === '0') continue // Skip empty or zero template rows
    const store = fg[r.store_code?.toUpperCase()]
    if (!store) go(P, 'error', `Row ${i + 2}: no FG store with code "${r.store_code}".`)
    const pcs = n(rawPcs)
    if (!(pcs > 0) || !Number.isInteger(pcs)) go(P, 'error', `Row ${i + 2}: pcs "${r.pcs}" must be a whole number above 0.`)
    for (const k of ['skin', 'width', 'length', 'thickness']) if (r[k] !== '' && !(n(r[k]) > 0)) go(P, 'error', `Row ${i + 2}: ${k} "${r[k]}" is not a number.`)
    if (!r.brand) go(P, 'error', `Row ${i + 2}: brand is required.`)
    lines.push({
      store, qty: pcs, note: file.name, brand: r.brand, grade: r.grade || null, color_code: r.color_code || null, color_name: r.color_name || null,
      core: r.core || null, skin: n(r.skin), width: n(r.width), length: n(r.length), thickness: n(r.thickness),
      ...(String(r.batch || '').trim() && { batch: String(r.batch).trim().toUpperCase() }),
    })
  }
  if (!lines.length) go(P, 'error', 'No products with pcs > 0 were found in the file. Enter piece counts for the items you have in stock.')
  const { data: no, error } = await db().rpc('post_fg_adjustment', { p_type: 'OPENING', p_date: date, p_lines: lines, p_by: me.full_name })
  if (error) go(P, 'error', /batch_no/.test(error.message) ? 'Run migrate-043.sql in Supabase first: it adds batches to FG stock.' : err(error).error)
  await logEvent(null, me, 'FG opening stock loaded', `${no} · ${plural(lines.length, 'line')} · ${fmt(lines.reduce((s, l) => s + l.qty, 0))} pcs · ${file.name}`)
  done(P, `${no}: FG opening stock loaded for ${plural(lines.length, 'line')}.`)
}

// Find or create an FG item on the fly for custom specs or Make-to-Stock.
export async function getOrCreateFgItem(input) {
  await requireRole('manager')
  const brand = String(input.brand || '').trim()
  const grade = String(input.grade || '').trim()
  const color_code = String(input.color_code || '').trim()
  const color_name = String(input.color_name || '').trim()
  const core = String(input.core || '').trim()
  const skin = input.skin != null && input.skin !== '' ? num(input.skin) : null
  const width = num(input.width)
  const length = num(input.length)
  const thickness = num(input.thickness)

  if (!brand) return { error: 'Brand is required.' }
  if (!(width > 0)) return { error: 'Width must be greater than 0.' }
  if (!(length > 0)) return { error: 'Length must be greater than 0.' }
  if (!(thickness > 0)) return { error: 'Thickness must be greater than 0.' }

  const { data: id, error } = await db().rpc('fg_item_for', {
    p_brand: brand,
    p_grade: grade || null,
    p_color: color_code || null,
    p_color_name: color_name || null,
    p_core: core || null,
    p_skin: Number.isFinite(skin) ? skin : null,
    p_width: width,
    p_length: length,
    p_thickness: thickness,
    p_b: false,
  })
  if (error) return err(error)

  const { data: item, error: fetchErr } = await db()
    .from('fg_items')
    .select('id, code, brand, grade, color_code, color_name, core, skin, width, length, thickness, b_grade, m2_per_pc')
    .eq('id', id)
    .single()

  if (fetchErr) return err(fetchErr)
  return { item }
}

// Auto-issue a plan's raw material from the plant's RM store to its line. The BOM (calcDprBOM)
// gives the quantities; auto_issue_plan (migrate-020) moves only the shortfall, in one transaction.
// Called from a plain form, so every outcome redirects with a toast (a returned { error } would be lost).
export async function autoIssuePlan(planId, fd) {
  const me = await requireRole('manager')
  // From the Production orders pop-up (back = the list): a problem reopens the pop-up, success shows the list.
  const list = String(fd?.get('back') || '').startsWith('/production') ? String(fd.get('back')) : null
  const back = list ? `${list}${list.includes('?') ? '&' : '?'}issue=${planId}` : `/production/order/${planId}`
  const okTo = list || back
  const { data: plan } = await db().from('production_plans')
    .select('id, plan_no, line:stores(name), items:plan_items(qty, f:fg_items(*))')
    .eq('id', planId).maybeSingle()
  if (!plan) go('/production', 'error', 'Plan not found.')

  let lines
  let hasCustomBatches = false
  if (fd?.get('rm_custom') === '1') {
    const mats = fd.getAll('rm_material')
    const qtys = fd.getAll('rm_qty')
    const batchInputs = fd.getAll('rm_batches')
    // Nothing left to issue (the order already has it all on the line): it just moves on to the line.
    if (!mats.length && fd.get('from_order') === '1') {
      await release(planId, pendingNote(fd))
      go(okTo, 'ok', `Nothing to issue: the line already has this order's raw material. It's on the line now.`)
    }
    if (!mats.length) go(back, 'error', 'Add at least one raw material to issue, or press Reset to BOM.')
    lines = []
    for (let i = 0; i < mats.length; i++) {
      const m = Number(mats[i])
      const q = Number(qtys[i])
      if (!Number.isInteger(m) || m <= 0) go(back, 'error', `Row ${i + 1}: pick a raw material or remove the row.`)
      if (!Number.isFinite(q) || q <= 0) go(back, 'error', `Row ${i + 1}: quantity must be above 0.`)
      let batches = []
      if (batchInputs[i]) {
        try {
          batches = JSON.parse(batchInputs[i])
            .filter((b) => Number(b?.qty) > 0)
            .map((b) => ({ batch_no: String(b.batch_no || '').trim().toUpperCase(), qty: Number(b.qty) }))
        } catch {
          go(back, 'error', `Row ${i + 1}: batch split could not be read. Reload and try again.`)
        }
        if (batches.some((b) => !b.batch_no)) go(back, 'error', `Row ${i + 1}: batch number is missing.`)
        if (batches.length) hasCustomBatches = true
      }
      lines.push({ material: m, qty: q, ...(batches.length && { batches }) })
    }
  } else {
    const { settings } = await listCoreSettings()
    // invMasters reads every material: a plain select stops at Supabase's 1,000 rows (there are 2,000+).
    const { materials } = await invMasters()
    const bom = calcDprBOM(
      (plan.items || []).filter((i) => i.f && Number(i.qty) > 0).map((i) => ({ fg_item: i.f, good_qty: Number(i.qty) })),
      settings, materials,
    )
    if (bom.missingCores?.length) go(back, 'error', `No BOM settings for core type ${bom.missingCores.join(', ')}. Add it on the BOM page first.`)
    // Refuse rather than issue part of the plan's material without saying so.
    const unmatched = bom.filter((r) => !r.material_id && r.system_qty > 0).map((r) => r.layer_name)
    if (unmatched.length) go(back, 'error', `No material in Materials for: ${unmatched.join(', ')}. Add it under Materials, or issue this plan by hand.`)
    lines = bom.filter((r) => r.material_id && r.system_qty > 0).map((r) => ({ material: r.material_id, qty: r.system_qty }))
    if (!lines.length) go(back, 'error', 'No raw material could be matched to this plan. Check the BOM settings and materials.')
  }

  const rpcName = hasCustomBatches ? 'auto_issue_plan_batches' : 'auto_issue_plan'
  const { data: no, error } = await db().rpc(rpcName, { p_plan_id: plan.id, p_lines: lines, p_by: me.full_name })
  if (error && hasCustomBatches && /Could not find the function|does not exist/.test(error.message)) {
    go(back, 'error', 'Run migrate-036.sql in Supabase first: choosing batches on Issue RM needs it.')
  }
  if (error) go(back, 'error', `Issue failed: ${invError(error)}`)
  await release(planId, pendingNote(fd))
  if (no === 'ALREADY_STOCKED') go(okTo, 'ok', `The line already has the raw material for ${plan.plan_no}: it's on the line now.`)
  await logEvent(null, me, 'Material issued', `${no} · to ${plan.line?.name} for ${plan.plan_no}${pendingNote(fd) ? ` · ${pendingNote(fd)}` : ''}`)
  go(okTo, 'ok', `${no}: raw material issued to ${plan.line?.name}. ${plan.plan_no} is on the line now.`)
}

// "Issue what's available" leaves material still to come; it's noted on the order.
const pendingNote = (fd) => (fd?.get('partial') === '1' && str(fd, 'pending') ? `Waiting for RM: ${str(fd, 'pending')}`.slice(0, 200) : null)

// Released to the line (migrate-024 released_at): RM issued or started anyway. Private: not a callable action.
async function release(planId, note = null) {
  return db().from('production_plans').update({ released_at: new Date().toISOString(), ...(note && { release_note: note }) })
    .eq('id', planId).eq('status', 'OPEN').is('released_at', null)
}

// The line starts without the raw material issued (material coming, issued by hand), with the reason.
export async function startPlanAnyway(fd) {
  const me = await requireRole('manager')
  const id = str(fd, 'id')
  const list = str(fd, 'back').startsWith('/production') ? str(fd, 'back') : null
  const back = list ? `${list}${list.includes('?') ? '&' : '?'}issue=${id}` : `/production/order/${id}`
  const reason = str(fd, 'reason').slice(0, 200)
  if (!reason) go(back, 'error', 'Give the reason the line starts without its raw material.')
  const { data: p } = await db().from('production_plans').select('id, plan_no').eq('id', id).maybeSingle()
  if (!p) go('/production', 'error', 'Production order not found.')
  const { error } = await release(p.id, reason)
  if (error) go(back, 'error', /released_at|release_note/.test(error.message) ? 'Run migrate-024.sql in Supabase first.' : error.message)
  await logEvent(null, me, 'Production started without RM issued', `${p.plan_no} · ${reason}`)
  go(list || back, 'ok', `${p.plan_no} is on the line (started without its raw material issued).`)
}

// The rest of a production order won't be made: it stops; what was made still goes through QC.
export async function closePlanShort(fd) {
  const me = await requireRole('plant')
  const id = str(fd, 'id')
  const back = `/production/order/${id}`
  const reason = str(fd, 'reason').slice(0, 200)
  if (!reason) go(back, 'error', 'Give the reason the rest will not be made.')
  const { data, error } = await db().from('production_plans').update({ status: 'DONE', close_reason: reason }).eq('id', id).eq('status', 'OPEN').select('plan_no')
  if (error) go(back, 'error', /close_reason/.test(error.message) ? 'Run migrate-024.sql in Supabase first.' : error.message)
  if (!data?.length) go(back, 'error', 'That production order is already closed.')
  await logEvent(null, me, 'Production order closed short', `${data[0].plan_no} · ${reason}`)
  revalidatePath('/', 'layout')
  go(back, 'ok', `${data[0].plan_no} closed: the rest won't be made.`)
}

// Cancel a production order nothing was made on yet; it stays listed as Cancelled, with the reason. Raw material
// already issued stays on the line (issue it back to the store by hand if needed).
export async function cancelPlan(fd) {
  const me = await requireRole('manager')
  const id = str(fd, 'id')
  const back = `/production/order/${id}`
  const reason = str(fd, 'reason').slice(0, 200)
  if (!reason) go(back, 'error', 'Give the reason for cancelling.')
  const { count } = await db().from('productions').select('id', { count: 'exact', head: true }).eq('plan_id', id)
  if (count) go(back, 'error', 'Production was already recorded on this order: use Close short instead.')
  const { data, error } = await db().from('production_plans').update({ status: 'CANCELLED', close_reason: reason }).eq('id', id).eq('status', 'OPEN').select('plan_no')
  if (error) go(back, 'error', /CANCELLED|check constraint/.test(error.message) ? 'Run migrate-024.sql in Supabase first.' : error.message)
  if (!data?.length) go(back, 'error', 'Only an open production order can be cancelled.')
  await logEvent(null, me, 'Production order cancelled', `${data[0].plan_no} · ${reason}`)
  revalidatePath('/', 'layout')
  go(back, 'ok', `${data[0].plan_no} cancelled.`)
}

// Cut B-grade sheets to another size (migrate-028); the offcut goes to the Scrap Yard as rejected panels.
export async function cutFg(_prev, fd) {
  const me = await requireRole('manager')
  const date = dateOf(fd)
  if (!date || date > today()) return { error: 'Pick the date, not in the future.' }
  const head = {
    date, store: Number(str(fd, 'store')), item: Number(str(fd, 'item')), sheets: num(str(fd, 'sheets')), pieces: num(str(fd, 'pieces')),
    width: num(str(fd, 'width')), length: num(str(fd, 'length')), a_grade: str(fd, 'result') === 'A', note: str(fd, 'note'), by: me.full_name,
  }
  if (!head.store) return { error: 'Pick the FG store.' }
  if (!head.item) return { error: 'Pick the B-grade sheet to cut.' }
  const { data: no, error } = await db().rpc('cut_fg', { p_head: head })
  if (error) return { error: /Could not find the function|does not exist/.test(error.message) ? 'Run migrate-028.sql in Supabase first.' : error.message }
  await logEvent(null, me, 'B-grade cut to size', `${no} · ${head.sheets} sheet(s) → ${head.pieces} pcs ${head.width} x ${head.length} (${head.a_grade ? 'A' : 'B'}-grade)`)
  done('/production/fg/cut', `${no} saved.`)
}

// ── FM/09 online / final inspection on a production entry (migrate-035) ──
// One timed reading (kind ONLINE), or the DPR's final tests (kind FINAL, saved over the earlier one).
// results: JSON { check code: value } from InspectionForm; out-of-spec values only warn.
export async function saveInspection(_prev, fd) {
  const me = await requireRole('plant')
  const id = Number(str(fd, 'production'))
  const kind = str(fd, 'kind') === 'FINAL' ? 'FINAL' : 'ONLINE'
  const back = `/production/dpr?view=${id}`
  let results = {}
  try { results = JSON.parse(str(fd, 'results') || '{}') } catch { return { error: 'The readings could not be read. Reload and try again.' } }
  results = Object.fromEntries(Object.entries(results).filter(([, v]) => v !== '' && v != null))
  if (!Object.keys(results).length) return { error: 'Fill at least one reading.' }
  const row = {
    production_id: id, kind, results, remarks: str(fd, 'remarks') || null, by_name: me.full_name,
    reading_time: kind === 'ONLINE' ? str(fd, 'reading_time') || null : null,
    fg_item_id: kind === 'ONLINE' ? Number(str(fd, 'fg_item')) || null : null,
  }
  if (kind === 'ONLINE' && !row.reading_time) return { error: 'Give the time of the reading.' }
  const { data: p } = await db().from('productions').select('dpr_no').eq('id', id).maybeSingle()
  if (!p) return { error: 'That production entry no longer exists.' }
  // Final tests: one per DPR, so a new save replaces the old one.
  if (kind === 'FINAL') await db().from('dpr_inspections').delete().eq('production_id', id).eq('kind', 'FINAL')
  const { error } = await db().from('dpr_inspections').insert(row)
  if (error) return { error: /dpr_inspections|does not exist/.test(error.message) ? 'Run migrate-035.sql in Supabase first.' : error.message }
  await logEvent(null, me, kind === 'FINAL' ? 'FM/09 final tests saved' : 'FM/09 reading added', `${p.dpr_no}${row.reading_time ? ` · ${row.reading_time}` : ''}`)
  done(back, kind === 'FINAL' ? 'Final tests saved.' : `Reading ${row.reading_time} added.`)
}

export async function deleteInspection(fd) {
  const me = await requireRole('plant')
  const id = Number(str(fd, 'id'))
  const { data: r } = await db().from('dpr_inspections').select('production_id, reading_time, p:productions(dpr_no)').eq('id', id).maybeSingle()
  if (!r) go('/production/dpr', 'error', 'That reading no longer exists.')
  await db().from('dpr_inspections').delete().eq('id', id)
  await logEvent(null, me, 'FM/09 reading removed', `${r.p?.dpr_no}${r.reading_time ? ` · ${r.reading_time}` : ''}`)
  done(`/production/dpr?view=${r.production_id}`, 'Reading removed.')
}
