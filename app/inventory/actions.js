'use server'
import { redirect } from 'next/navigation'
import { db, go, logEvent, requireRole } from '@/lib/server'
import { invError, invMasters } from '@/lib/inventory'
import { parseCSV } from '@/lib/csv'
import { removeInvoices, saveInvoice } from '@/lib/drive'
import { plural, qty as fmt, today } from '@/lib/tas'

// Inventory phase 1: admin and manager do everything; only admin approves or rejects a PO.
// Form actions (useActionState) return { error } so the typed lines stay; the rest redirect with a toast.
const str = (fd, k) => String(fd.get(k) || '').trim()
const num = (v) => (String(v ?? '').trim() === '' ? NaN : Number(v))
const dateOf = (fd) => {
  const d = str(fd, 'date') || today()
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= today() ? d : null
}
const done = (path, msg) => redirect(`${path}${path.includes('?') ? '&' : '?'}ok=${encodeURIComponent(msg)}`)

// LinesForm rows -> [{ material, qty, rate }] or { error }. signed: adjustments, any non-zero quantity.
function readLines(fd, { signed = false } = {}) {
  const mats = fd.getAll('material')
  const qtys = fd.getAll('qty')
  const rates = fd.getAll('rate')
  const out = []
  for (let i = 0; i < mats.length; i++) {
    const q = num(qtys[i])
    const r = rates.length ? num(rates[i] || 0) : 0
    if (!mats[i]) return { error: `Line ${i + 1}: pick a material.` }
    if (!(signed ? q && Number.isFinite(q) : q > 0)) return { error: `Line ${i + 1}: enter a quantity${signed ? ' other than 0' : ' above 0'}.` }
    if (!(r >= 0)) return { error: `Line ${i + 1}: the rate must be 0 or more.` }
    out.push({ material: Number(mats[i]), qty: q, rate: r })
  }
  return out.length ? out : { error: 'Add at least one material line.' }
}

// ── Purchase orders ──
export async function createPO(_prev, fd) {
  const me = await requireRole('manager')
  const date = dateOf(fd)
  if (!date) return { error: 'Pick a PO date, not in the future.' }
  if (!str(fd, 'plant')) return { error: 'Pick the plant the material is for.' }
  const lines = readLines(fd)
  if (lines.error) return lines
  // Currency, its rate to SAR and tax per line (migrate-029).
  const currency = (str(fd, 'currency') || 'SAR').toUpperCase()
  if (!/^[A-Z]{3}$/.test(currency)) return { error: 'Pick the PO currency.' }
  const fx = currency === 'SAR' ? 1 : num(str(fd, 'fx'))
  if (!(fx > 0)) return { error: `Enter how many SAR 1 ${currency} is.` }
  const taxes = fd.getAll('tax')
  for (let i = 0; i < lines.length; i++) {
    const tax = num(taxes[i] || 0)
    if (!(tax >= 0 && tax <= 100)) return { error: `Line ${i + 1}: tax must be 0 to 100%.` }
    lines[i].tax = tax
  }
  if (currency !== 'SAR' || lines.some((l) => l.tax)) {
    const { error: col } = await db().from('po_items').select('tax_pct').limit(1)
    if (col) return { error: 'Run migrate-029.sql in Supabase first: it adds currency and tax to purchase orders.' }
  }
  const { data: no, error } = await db().rpc('create_po', {
    p_head: { date, plant: str(fd, 'plant'), vendor: str(fd, 'vendor'), notes: str(fd, 'notes'), by: me.full_name, currency, fx },
    p_lines: lines,
  })
  if (error) return { error: invError(error) }
  const { data: po } = await db().from('purchase_orders').select('id, vendor_name').eq('po_no', no).single()
  await logEvent(null, me, 'PO created', `${no} · ${po.vendor_name} · ${plural(lines.length, 'line')}`)
  done('/inventory/po', `${no} created. An admin approves it before goods can be received.`)
}

// Approve / reject (admin) and close (admin or manager): only from the status each one expects.
async function setPOStatus(fd, me, from, patch, action) {
  const id = str(fd, 'id')
  const path = str(fd, 'back') || `/inventory/po?view=${id}`
  const { data, error } = await db().from('purchase_orders')
    .update({ ...patch, action_by: me.full_name, action_at: new Date().toISOString() })
    .eq('id', id).in('status', [].concat(from)).select('po_no')
  if (error) go(path, 'error', invError(error))
  if (!data?.length) go(path, 'error', 'This PO changed meanwhile: check its status and try again.')
  await logEvent(null, me, action, `${data[0].po_no}${patch.reason ? ` · ${patch.reason}` : ''}`)
  done(path, `${data[0].po_no}: ${action.replace('PO ', '').toLowerCase()}.`)
}

export async function approvePO(fd) {
  const me = await requireRole('admin')
  await setPOStatus(fd, me, 'PENDING', { status: 'APPROVED' }, 'PO approved')
}

export async function rejectPO(fd) {
  const me = await requireRole('admin')
  const reason = str(fd, 'reason')
  const back = str(fd, 'back') || `/inventory/po?view=${str(fd, 'id')}`
  if (!reason) go(back, 'error', 'Give a reason for rejecting it.')
  await setPOStatus(fd, me, 'PENDING', { status: 'REJECTED', reason }, 'PO rejected')
}

export async function closePO(fd) {
  const me = await requireRole('manager')
  const reason = str(fd, 'reason')
  const back = str(fd, 'back') || `/inventory/po?view=${str(fd, 'id')}`
  if (!reason) go(back, 'error', 'Give a reason for closing it before everything arrived.')
  await setPOStatus(fd, me, ['APPROVED', 'ON_HOLD'], { status: 'CLOSED', reason }, 'PO closed')
}

// ── GRN and incoming QC ──
export async function createGRN(_prev, fd) {
  const me = await requireRole('manager')
  const date = dateOf(fd)
  if (!date) return { error: 'Pick the date the goods arrived, not in the future.' }
  // rate: the price actually charged (prefilled with the PO rate); left out when blank, so the PO rate is kept.
  const lines = fd.getAll('po_item').map((id) => {
    const rate = num(fd.get(`rate_${id}`))
    return { po_item: Number(id), qty: num(fd.get(`qty_${id}`)), ...(Number.isNaN(rate) ? {} : { rate }) }
  }).filter((l) => !Number.isNaN(l.qty) && l.qty !== 0)
  if (lines.some((l) => !(l.qty > 0))) return { error: 'Received quantities must be above 0.' }
  if (lines.some((l) => l.rate < 0)) return { error: "A rate can't be below 0." }
  if (!lines.length) return { error: 'Enter the received quantity on at least one line.' }
  const { data: no, error } = await db().rpc('create_grn', {
    p_head: { po: str(fd, 'po'), store: str(fd, 'store'), date, invoice_no: str(fd, 'invoice_no'), notes: str(fd, 'notes'), by: me.full_name },
    p_lines: lines,
  })
  if (error) return { error: invError(error) }
  const { data: g } = await db().from('grns').select('id, po:purchase_orders(po_no)').eq('grn_no', no).single()
  // Vendor invoice file (optional) goes to Google Drive after the GRN is saved, so a failed upload never loses the receipt.
  const file = fd.get('invoice_file')
  let fileNote = ''
  if (file?.size) {
    if (!/^(application\/pdf|image\/)/.test(file.type)) fileNote = ' The invoice file was not attached: only PDF or image files can be uploaded.'
    else {
      let key = null
      try { key = await saveInvoice(`${no} - ${file.name}`, file, 'Vendor Invoices') } catch (e) { console.error('GRN invoice upload:', e.message) }
      const { error: e2 } = key ? await db().from('grns').update({ invoice_path: key }).eq('id', g.id) : { error: null }
      if (!key) fileNote = ' The invoice file could not be saved to Google Drive; try again later.'
      else if (e2) {
        await removeInvoices([key]).catch(() => {})
        fileNote = /invoice_path/.test(e2.message) ? ' The invoice file was not attached: run supabase/migrate-038.sql in Supabase first.' : ` The invoice file was not attached: ${e2.message}`
      }
    }
  }
  await logEvent(null, me, 'GRN created', `${no} · ${g.po.po_no} · ${plural(lines.length, 'line')}${file?.size && !fileNote ? ` · invoice ${file.name}` : ''}`)
  const back = str(fd, 'back')
  done(back || '/inventory/po?tab=grn', `${no} saved.${fileNote} Enter the QC result to put the accepted quantity into stock.`)
}

// QC ends with a decision (the form's Pass / Reject buttons, QC_DECISION in grn/qc.js).
// Pass: accepted quantity goes into stock (any rejected quantity typed on a line is still rejected).
// Reject: everything received is rejected (back on the PO as pending), needs a reason, and the PO goes On hold.
export async function qcGRN(_prev, fd) {
  const me = await requireRole('manager')
  const id = str(fd, 'id')
  const path = str(fd, 'back') || `/inventory/po?view_grn=${id}`
  const reject = str(fd, 'decision') === 'REJECT'
  // Batch rows with checklist results (migrate-030): one JSON field from GrnQcForm.
  if (str(fd, 'batches')) {
    let lines
    try { lines = JSON.parse(str(fd, 'batches')) } catch { return { error: 'The check form could not be read. Reload and try again.' } }
    if (reject) {
      const why = lines.flatMap((l) => l.batches).map((b) => b.reason).find(Boolean)
      if (!why) return { error: 'Type why it is rejected in Remarks / reason, then press Reject.' }
      for (const l of lines) for (const b of l.batches) Object.assign(b, { rejected: b.qty, reason: b.reason || why })
    }
    for (const l of lines) {
      for (const [n, b] of l.batches.entries()) {
        if (!(b.qty > 0)) return { error: `Batch ${n + 1}: enter its quantity.` }
        if (!(b.rejected >= 0 && b.rejected <= b.qty)) return { error: `Batch ${n + 1}: rejected must be between 0 and its quantity.` }
        if (b.rejected > 0 && !b.reason) return { error: `Batch ${n + 1}: say why it was rejected.` }
      }
    }
    const { data: no, error } = await db().rpc('qc_grn_batches', { p_grn: Number(id), p_lines: lines, p_by: me.full_name })
    if (error) return { error: /Could not find the function|does not exist/.test(error.message) ? 'Run migrate-030.sql in Supabase first.' : invError(error) }
    const nb = lines.reduce((t, l) => t + l.batches.length, 0)
    const rej = lines.filter((l) => l.batches.some((b) => b.rejected > 0))
    const hold = reject ? await holdPO(id, me, lines.flatMap((l) => l.batches)[0].reason) : ''
    await logEvent(null, me, reject ? 'GRN rejected at QC' : 'GRN QC done', `${no} · ${plural(nb, 'batch', 'batches')}${reject ? ' · all rejected' : rej.length ? ` · ${plural(rej.length, 'line')} with rejections` : ' · all accepted'}`)
    done(path, reject ? `${no}: rejected, nothing went into stock.${hold}` : `${no}: passed with ${plural(nb, 'batch', 'batches')}, accepted quantity is in stock.`)
  }
  let lines = fd.getAll('item').map((i) => ({ id: Number(i), rejected: num(fd.get(`rej_${i}`) || 0), remarks: str(fd, `rem_${i}`) }))
  if (reject) {
    const why = lines.map((l) => l.remarks).find(Boolean)
    if (!why) return { error: 'Type why it is rejected in Reason, then press Reject.' }
    const { data: items } = await db().from('grn_items').select('id, qty').eq('grn_id', id)
    const qtyOf = Object.fromEntries((items || []).map((i) => [i.id, Number(i.qty)]))
    lines = lines.map((l) => ({ ...l, rejected: qtyOf[l.id] ?? l.rejected, remarks: l.remarks || why }))
  }
  if (lines.some((l) => !(l.rejected >= 0))) return { error: 'Rejected quantities must be 0 or more.' }
  if (lines.some((l) => l.rejected > 0 && !l.remarks)) return { error: 'Say why on every line with a rejected quantity.' }
  const { data: no, error } = await db().rpc('qc_grn', { p_grn: Number(id), p_lines: lines, p_by: me.full_name })
  if (error) return { error: invError(error) }
  const rej = lines.filter((l) => l.rejected > 0)
  const hold = reject ? await holdPO(id, me, lines[0].remarks) : ''
  await logEvent(null, me, reject ? 'GRN rejected at QC' : 'GRN QC done', `${no}${reject ? ' · all rejected' : rej.length ? ` · ${plural(rej.length, 'line')} with rejections` : ' · all accepted'}`)
  done(path, reject ? `${no}: rejected, nothing went into stock.${hold}` : `${no}: passed, accepted quantity is in stock.`)
}

// A GRN rejected at QC puts its PO On hold (migrate-039): no more GRNs until Release hold or Close.
// Returns the sentence the toast adds.
async function holdPO(grnId, me, why) {
  const { data: g } = await db().from('grns').select('grn_no, po:purchase_orders(id, po_no)').eq('id', grnId).single()
  const { data, error } = await db().from('purchase_orders')
    .update({ status: 'ON_HOLD', reason: `${g.grn_no} rejected at QC: ${why}`, action_by: me.full_name, action_at: new Date().toISOString() })
    .eq('id', g.po.id).eq('status', 'APPROVED').select('id')
  if (error) return /status_check/.test(error.message) ? ` ${g.po.po_no} could not go on hold: run supabase/migrate-039.sql in Supabase first.` : ` ${g.po.po_no} could not go on hold: ${error.message}`
  if (!data?.length) return ''
  await logEvent(null, me, 'PO on hold', `${g.po.po_no} · ${g.grn_no} rejected at QC: ${why}`)
  return ` ${g.po.po_no} is on hold until it is released or closed.`
}

// On hold → Approved again (goods can be received), e.g. the vendor will replace the rejected material.
export async function releasePO(fd) {
  const me = await requireRole('manager')
  await setPOStatus(fd, me, 'ON_HOLD', { status: 'APPROVED', reason: str(fd, 'reason') || null }, 'PO hold released')
}

// ── Issue / transfer between stores ──
export async function createTransfer(_prev, fd) {
  const me = await requireRole('manager')
  const date = dateOf(fd)
  if (!date) return { error: 'Pick the issue date, not in the future.' }
  const [from, to] = [str(fd, 'from'), str(fd, 'to')]
  if (!from || !to) return { error: 'Pick the store it comes from and the store or line it goes to.' }
  if (from === to) return { error: 'From and To must be different stores.' }
  const lines = readLines(fd)
  if (lines.error) return lines
  // Batches the store chose per line (migrate-033): JSON [{ batch_no, qty }], or empty = oldest first.
  const picks = fd.getAll('batches')
  const withBatches = lines.map(({ material, qty }, i) => {
    let batches = []
    try { batches = picks[i] ? JSON.parse(picks[i]).filter((b) => b.qty > 0) : [] } catch { batches = [] }
    return { material, qty, ...(batches.length && { batches }) }
  })
  const bad = withBatches.findIndex((l) => l.batches && Math.abs(l.batches.reduce((t, b) => t + b.qty, 0) - l.qty) > 0.0005)
  if (bad >= 0) return { error: `Line ${bad + 1}: the batches must add up to its quantity.` }
  const { data: no, error } = await db().rpc('create_transfer', {
    p_head: { from, to, date, requested_by: str(fd, 'requested_by'), notes: str(fd, 'notes'), by: me.full_name },
    p_lines: withBatches,
  })
  if (error) return { error: invError(error) }
  // Issued for a production plan (migrate-017): link it, so the plan lists its RM issues.
  if (str(fd, 'plan')) await db().from('transfers').update({ plan_id: str(fd, 'plan') }).eq('doc_no', no)
  const { data: t } = await db().from('transfers').select('id').eq('doc_no', no).single()
  await logEvent(null, me, 'Material issued', `${no} · ${plural(lines.length, 'line')}`)
  done(`/inventory/issue/${t.id}`, `${no} saved.`)
}

// ── Opening stock and adjustments ──
export async function postAdjustment(_prev, fd) {
  const me = await requireRole('manager')
  const date = dateOf(fd)
  if (!date) return { error: 'Pick the date, not in the future.' }
  const store = Number(str(fd, 'store'))
  const reason = str(fd, 'reason')
  if (!store) return { error: 'Pick the store.' }
  if (!reason) return { error: 'Give the reason (e.g. stock count difference, damaged).' }
  const lines = readLines(fd, { signed: true })
  if (lines.error) return lines
  const { data: no, error } = await db().rpc('post_adjustment', {
    p_type: 'ADJUST', p_date: date, p_by: me.full_name,
    p_lines: lines.map(({ material, qty }) => ({ store, material, qty, note: reason })),
  })
  if (error) return { error: invError(error) }
  await logEvent(null, me, 'Stock adjusted', `${no} · ${plural(lines.length, 'line')} · ${reason}`)
  const back = str(fd, 'back') || '/inventory'
  done(back, `${no} posted.`)
}

// Go-live stock from Excel (CSV): store_code, material_code, qty, and an optional batch column (one row per batch).
// Refused for any store + material that
// already has stock entries, so it can't be loaded twice.
export async function importOpening(fd) {
  const me = await requireRole('manager')
  const P = str(fd, 'back') || '/inventory'
  const date = dateOf(fd)
  if (!date) go(P, 'error', 'Pick the opening date, not in the future.')
  const file = fd.get('file')
  if (!file?.size) go(P, 'error', 'Choose a CSV file first.')
  const rows = parseCSV(await file.text())
  if (!rows.length) go(P, 'error', 'That file has no rows under the header.')
  if (!['store_code', 'material_code', 'qty'].every((h) => h in rows[0])) go(P, 'error', 'The header row must be: store_code, material_code, qty.')
  const { stores, materials } = await invMasters()
  const store = Object.fromEntries(stores.map((s) => [s.code.toUpperCase(), s.id]))
  const mat = Object.fromEntries(materials.map((m) => [m.code.toUpperCase(), m.id]))
  const seen = new Set()
  const lines = []
  for (const [i, r] of rows.entries()) {
    const rawQ = String(r.qty || '').trim().replace(/,/g, '')
    if (!rawQ || rawQ === '0') continue // Skip empty or zero template rows
    const q = num(rawQ)
    if (!(q > 0)) go(P, 'error', `Row ${i + 2}: qty "${r.qty}" must be above 0.`)
    const s = store[r.store_code.toUpperCase()]
    const m = mat[r.material_code.toUpperCase()]
    if (!s) go(P, 'error', `Row ${i + 2}: no store with code "${r.store_code}".`)
    if (!m) go(P, 'error', `Row ${i + 2}: no material with code "${r.material_code}".`)
    const batch = String(r.batch || '').trim().toUpperCase()
    if (seen.has(`${s}-${m}-${batch}`)) go(P, 'error', `Row ${i + 2}: ${r.material_code} in ${r.store_code}${batch ? `, batch ${batch},` : ''} appears twice.`)
    seen.add(`${s}-${m}-${batch}`)
    lines.push({ store: s, material: m, qty: q, note: file.name, ...(batch && { batch }) })
  }
  if (!lines.length) go(P, 'error', 'No materials with qty > 0 were found in the file. Enter quantities for the items you have in stock.')
  const { data: no, error } = await db().rpc('post_adjustment', { p_type: 'OPENING', p_date: date, p_lines: lines, p_by: me.full_name })
  if (error) go(P, 'error', invError(error))
  const total = lines.reduce((n, l) => n + l.qty, 0)
  await logEvent(null, me, 'Opening stock loaded', `${no} · ${plural(lines.length, 'line')} · ${fmt(total)} total · ${file.name}`)
  done(P, `${no}: opening stock loaded for ${plural(lines.length, 'line')}.`)
}


// ── BOM & Core Settings ──
export async function updateCoreSettingsAction(_prev, fd) {
  const me = await requireRole('manager')
  const coreType = str(fd, 'core_type')
  if (!coreType) return { error: 'Core type is required.' }
  const density = num(fd.get('density'))
  const scrapPct = num(fd.get('scrap_pct'))
  if (!(density > 0)) return { error: 'Density must be greater than 0.' }
  if (scrapPct < 0) return { error: 'Scrap % cannot be negative.' }

  const blendEnabled = fd.get('blend_enabled') === 'on' || fd.get('blend_enabled') === 'true' || fd.get('blend_enabled') === '1'
  let blendComponents = []
  const rawBlend = fd.get('blend_components_json')
  if (rawBlend) {
    try {
      blendComponents = JSON.parse(rawBlend)
    } catch {}
  }
  if (blendEnabled) {
    if (!blendComponents.length) return { error: 'Add at least one raw material to the core blend, or turn off the blend toggle.' }
    const totalRatio = blendComponents.reduce((sum, c) => sum + (Number(c.ratio_pct) || 0), 0)
    if (Math.abs(totalRatio - 100) > 0.5) return { error: `Blend percentages must add up to 100% (currently ${totalRatio}%).` }
    if (blendComponents.some((c) => !c.material_id)) return { error: 'Pick a stock material for every blend component.' }
  }

  try {
    const { saveCoreSetting } = await import('@/lib/bom-server')
    await saveCoreSetting({
      core_type: coreType,
      name: str(fd, 'name'),
      density,
      scrap_pct: scrapPct,
      uom: str(fd, 'uom') || 'KG',
      core_material_id: num(fd.get('core_material_id')) || null,
      adh_material_id: num(fd.get('adh_material_id')) || null,
      adh_rate_per_m2: num(fd.get('adh_rate_per_m2')) || 0.090,
      mask_material_id: num(fd.get('mask_material_id')) || null,
      mask_rate_per_m2: num(fd.get('mask_rate_per_m2')) || 1.020,
      bottom_skin_mode: str(fd, 'bottom_skin_mode') || 'SAME_AS_TOP',
      blend_enabled: blendEnabled,
      blend_components: blendComponents,
    })
  } catch (e) {
    return { error: e.message }
  }
  // Outside the try: done() redirects by throwing, which the catch would turn into a "NEXT_REDIRECT" error.
  await logEvent(null, me, 'BOM Core Setting updated', `${coreType} · Density ${density} · Scrap ${scrapPct}%${blendEnabled ? ` · Blend (${blendComponents.length} materials)` : ''}`)
  const back = str(fd, 'back') || '/admin/bom'
  done(back, `Core settings for ${coreType} saved.`)
}

// ── Rejects & scrap (migrate-025): strip rejected panels, regrind plastic back into RM, sell scrap ──
const SCRAP_DOC = { STRIP: 'Strip', REGRIND: 'Regrind', SALE: 'Scrap sale' }
export async function postScrapDoc(_prev, fd) {
  const me = await requireRole('manager')
  const type = str(fd, 'type')
  if (!SCRAP_DOC[type]) return { error: 'Unknown form.' }
  const date = dateOf(fd)
  if (!date) return { error: 'Pick the date, not in the future.' }
  const store = Number(str(fd, 'store'))
  const out = (k, storeId) => ({ material: Number(str(fd, `${k}_material`)), qty: num(str(fd, `${k}_qty`)), store: storeId })
  const outs = type === 'STRIP' ? [out('alu', store), out('plastic', store)].filter((o) => o.qty > 0)
    : type === 'REGRIND' ? [out('regrind', Number(str(fd, 'rm_store')))] : []
  if (type === 'STRIP' && !outs.length) return { error: 'Type the aluminium and plastic kg you got.' }
  const { data: no, error } = await db().rpc('post_scrap_doc', {
    p_type: type,
    p_head: { date, store, material: Number(str(fd, 'material')), qty: num(str(fd, 'qty')), outs, buyer: str(fd, 'buyer'), rate: num(str(fd, 'rate') || 0), note: str(fd, 'note'), by: me.full_name },
  })
  if (error) return { error: /Could not find the function|does not exist/.test(error.message) ? 'Run migrate-025.sql in Supabase first.' : error.message }
  await logEvent(null, me, `${SCRAP_DOC[type]} posted`, no)
  done('/inventory/scrap', `${no} saved.`)
}
