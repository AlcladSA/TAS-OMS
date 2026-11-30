'use server'
import { redirect } from 'next/navigation'
import { revalidatePath } from 'next/cache'
import { db, go, logEvent, requireRole } from '@/lib/server'
import { invError, invMasters } from '@/lib/inventory'
import { parseCSV } from '@/lib/csv'
import { SCRAP_TYPES, calcDprBOM, normalizeCore, standardFor } from '@/lib/bom'
import { listCoreSettings } from '@/lib/bom-server'
import { plural, qty as fmt, today } from '@/lib/tas'

// Phase 2 (FG side): admin and manager. Form actions return { error } so typed values stay; the rest redirect.
const str = (fd, k) => String(fd.get(k) || '').trim()
const num = (v) => (String(v ?? '').trim() === '' ? NaN : Number(v))
const dateOf = (fd) => {
  const d = str(fd, 'date') || today()
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null
}
const done = (path, msg) => redirect(`${path}${path.includes('?') ? '&' : '?'}ok=${encodeURIComponent(msg)}`)
const err = (e) => ({ error: invError(e).replace('migrate-015', 'migrate-017') })

// Planning board: one plan for a date + shift + line, from the qty_<fg item> inputs that are above 0.
export async function createPlan(_prev, fd) {
  const me = await requireRole('manager')
  const date = dateOf(fd)
  if (!date) return { error: 'Pick the plan date.' }
  if (!str(fd, 'line')) return { error: 'Pick the production line.' }
  // row = one line per customer order (item_ / oi_ / qty_ / remark_<row>) or "stock"; one product per order.
  const lines = fd.getAll('row').map((k) => ({
    item: Number(fd.get(`item_${k}`)), qty: num(fd.get(`qty_${k}`)), order_item: Number(fd.get(`oi_${k}`)) || null, remark: str(fd, `remark_${k}`).slice(0, 60),
  })).filter((l) => l.qty)
  if (lines.some((l) => !(l.qty > 0) || !Number.isInteger(l.qty))) return { error: 'Pieces must be whole numbers above 0.' }
  if (!lines.length) return { error: 'Enter the pieces to make on at least one line.' }
  if (new Set(lines.map((l) => l.item)).size > 1) return { error: 'A production order makes one product: plan each product on its own order.' }
  const { data: no, error } = await db().rpc('create_plan', {
    p_head: { date, shift: str(fd, 'shift'), line: str(fd, 'line'), notes: str(fd, 'notes'), by: me.full_name }, p_lines: lines,
  })
  if (error) return err(error)
  const { data: p } = await db().from('production_plans').select('id').eq('plan_no', no).single()
  await logEvent(null, me, 'Production order created', `${no} · ${plural(lines.length, 'line')} · ${fmt(lines.reduce((n, l) => n + l.qty, 0))} pcs`)
  revalidatePath('/', 'layout')
  done(`/production/order/${p.id}`, `${no} created. Next: issue its raw material.`)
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
  if (str(fd, 'plan')) done(`/production/order/${str(fd, 'plan')}`, `${no} saved. The good pieces now wait for QC.`)
  done(`/production/dpr/${p.id}`, `${no} saved. The good pieces now wait for FG QC.`)
}

// FG QC rows: row = production_items id; pass_ / b_ / reject_ / reason_. Rows left blank are skipped.
export async function qcProduction(_prev, fd) {
  const me = await requireRole('plant') // QC on the floor (manager and admin pass too)
  const lines = fd.getAll('row').map((id) => ({
    id: Number(id), pass: num(fd.get(`pass_${id}`) || 0), b: num(fd.get(`b_${id}`) || 0), reject: num(fd.get(`reject_${id}`) || 0), reason: str(fd, `reason_${id}`),
  })).filter((l) => l.pass || l.b || l.reject)
  if (!lines.length) return { error: 'Fill in at least one row (pass, B-grade or reject).' }
  if (lines.some((l) => l.reject > 0 && !l.reason)) return { error: 'Give the reason on every row with rejected pieces.' }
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
  const back = str(fd, 'back').startsWith('/production/order/') ? str(fd, 'back') : '/production/qc'
  done(back, `QC saved: ${t('pass')} pcs into FG stock${lines.some((l) => l.b) ? `, ${t('b')} as B-grade` : ''}.${readyText ? ` Ready to ship: ${readyText}.` : ''}`)
}

// FG adjustment (stock count correction), from LinesForm: material = FG item id, qty = ± pieces.
export async function postFgAdjustment(_prev, fd) {
  const me = await requireRole('manager')
  const date = dateOf(fd)
  if (!date || date > today()) return { error: 'Pick the date, not in the future.' }
  const store = Number(str(fd, 'store'))
  const reason = str(fd, 'reason')
  if (!store) return { error: 'Pick the FG store.' }
  if (!reason) return { error: 'Give the reason.' }
  const items = fd.getAll('material')
  const qtys = fd.getAll('qty').map(num)
  if (qtys.some((q) => !q || !Number.isInteger(q))) return { error: 'Pieces must be whole numbers other than 0.' }
  const { data: no, error } = await db().rpc('post_fg_adjustment', {
    p_type: 'ADJUST', p_date: date, p_by: me.full_name, p_lines: items.map((item, i) => ({ store, item: Number(item), qty: qtys[i], note: reason })),
  })
  if (error) return err(error)
  await logEvent(null, me, 'FG stock adjusted', `${no} · ${plural(items.length, 'line')} · ${reason}`)
  done('/production/fg', `${no} posted.`)
}

// FG opening stock from Excel (CSV): store_code, brand, grade, color_code, color_name, core, skin, width, length,
// thickness, pcs. Items are found or made from the attributes, as for order lines. Once per store + item.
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
    })
  }
  if (!lines.length) go(P, 'error', 'No products with pcs > 0 were found in the file. Enter piece counts for the items you have in stock.')
  const { data: no, error } = await db().rpc('post_fg_adjustment', { p_type: 'OPENING', p_date: date, p_lines: lines, p_by: me.full_name })
  if (error) go(P, 'error', err(error).error)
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
  const back = `/production/order/${planId}`
  const { data: plan } = await db().from('production_plans')
    .select('id, plan_no, line:stores(name), items:plan_items(qty, f:fg_items(*))')
    .eq('id', planId).maybeSingle()
  if (!plan) go('/production', 'error', 'Plan not found.')

  let lines
  if (fd?.get('rm_custom') === '1') {
    const mats = fd.getAll('rm_material')
    const qtys = fd.getAll('rm_qty')
    // Nothing left to issue (the order already has it all on the line): it just moves on to the line.
    if (!mats.length && fd.get('from_order') === '1') {
      await release(planId, pendingNote(fd))
      go(back, 'ok', `Nothing to issue: the line already has this order's raw material. It's on the line now.`)
    }
    if (!mats.length) go(back, 'error', 'Add at least one raw material to issue, or press Reset to BOM.')
    lines = []
    for (let i = 0; i < mats.length; i++) {
      const m = Number(mats[i])
      const q = Number(qtys[i])
      if (!Number.isInteger(m) || m <= 0) go(back, 'error', `Row ${i + 1}: pick a raw material or remove the row.`)
      if (!Number.isFinite(q) || q <= 0) go(back, 'error', `Row ${i + 1}: quantity must be above 0.`)
      lines.push({ material: m, qty: q })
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

  const { data: no, error } = await db().rpc('auto_issue_plan', { p_plan_id: plan.id, p_lines: lines, p_by: me.full_name })
  if (error) go(back, 'error', `Issue failed: ${invError(error)}`)
  await release(planId, pendingNote(fd))
  if (no === 'ALREADY_STOCKED') go(back, 'ok', `The line already has the raw material for ${plan.plan_no}: it's on the line now.`)
  await logEvent(null, me, 'Material issued', `${no} · to ${plan.line?.name} for ${plan.plan_no}${pendingNote(fd) ? ` · ${pendingNote(fd)}` : ''}`)
  go(back, 'ok', `${no}: raw material issued to ${plan.line?.name}. ${plan.plan_no} is on the line.`)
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
  const back = `/production/order/${id}`
  const reason = str(fd, 'reason').slice(0, 200)
  if (!reason) go(back, 'error', 'Give the reason the line starts without its raw material.')
  const { data: p } = await db().from('production_plans').select('id, plan_no').eq('id', id).maybeSingle()
  if (!p) go('/production', 'error', 'Production order not found.')
  const { error } = await release(p.id, reason)
  if (error) go(back, 'error', /released_at|release_note/.test(error.message) ? 'Run migrate-024.sql in Supabase first.' : error.message)
  await logEvent(null, me, 'Production started without RM issued', `${p.plan_no} · ${reason}`)
  go(back, 'ok', `${p.plan_no} is on the line (started without its raw material issued).`)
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
