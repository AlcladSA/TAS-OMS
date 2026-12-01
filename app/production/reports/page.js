import Link from 'next/link'
import { db, fetchAll, requireRole, rpcAll } from '@/lib/server'
import { invMasters, storeLabel } from '@/lib/inventory'
import { SHIFTS, prodMissing } from '@/lib/production'
import { day, money, qty, today } from '@/lib/tas'
import { DateRange, IntentLink, LinkBusy } from '../../ui'
import ProdTabs from '../ProdTabs'
import DailyConsumptionTable from './DailyConsumptionTable'
import { SCRAP_TYPES } from '@/lib/bom'

export const metadata = { title: 'Production Reports & Variance' }
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '')
const pct = (a, b) => (b > 0 ? `${(Math.round((a / b) * 1000) / 10).toFixed(1)}%` : '—')

export default async function Reports({ searchParams }) {
  const sp = await searchParams
  const subview = sp.tab || 'output'
  const to = isDay(sp.to) ? sp.to : today()
  const from = isDay(sp.from) && sp.from <= to ? sp.from : `${to.slice(0, 8)}01`

  const [, missing, { stores, materials }, items, moves, { data: wipNow }, varianceRes, scrapRes] = await Promise.all([
    requireRole('manager'),
    prodMissing(),
    invMasters(),
    fetchAll(() =>
      db()
        .from('production_items')
        .select('good_qty, rejected_qty, qc_pass, qc_b, qc_reject, f:fg_items(m2_per_pc), productions!inner(id, prod_date, shift, dpr_no, line_store_id, line:stores(id, name, plant_code))')
        .gte('productions.prod_date', from)
        .lte('productions.prod_date', to)
    ).catch(() => []),
    fetchAll(() =>
      db()
        .from('stock_moves')
        .select('store_id, qty, ref_type')
        .in('ref_type', ['ISSUE', 'USE'])
        .gte('move_date', from)
        .lte('move_date', to)
    ).catch(() => []),
    rpcAll('stock_summary', { p_from: to, p_to: to, p_plant: null, p_store: null }),
    db()
      .from('production_consumptions')
      .select('*, p:productions!inner(id, prod_date, shift, dpr_no, by_name, line:stores(id, name, plant_code)), m:materials!material_id(id, code, name, uom, cost_price), sm:materials!suggested_mat_id(id, code, name)')
      .gte('p.prod_date', from)
      .lte('p.prod_date', to)
      .order('id', { ascending: false })
      .then((r) => r, () => ({ data: [] })),
    // Scrap weighed on DPRs (migrate-022; empty until it runs).
    db()
      .from('production_wastage')
      .select('scrap_type, expected_kg, actual_kg, p:productions!inner(id, prod_date, shift, dpr_no, line:stores(id, name, plant_code))')
      .gte('p.prod_date', from)
      .lte('p.prod_date', to)
      .then((r) => r, () => ({ data: [] })),
  ])

  const line = Object.fromEntries(stores.map((s) => [s.id, s]))
  const wip = stores.filter((s) => s.type === 'WIP')
  const varianceList = varianceRes?.data || []

  // 1. Output, grouped by date + shift + line
  const out = {}
  for (const { productions: p, ...i } of items) {
    i.p = p
    const k = `${i.p.prod_date}|${i.p.shift}|${i.p.line_store_id}`
    const o = (out[k] ??= { date: i.p.prod_date, shift: i.p.shift, line: i.p.line_store_id, good: 0, m2: 0, rej: 0, pass: 0, b: 0, qcrej: 0 })
    o.good += Number(i.good_qty)
    o.m2 += i.good_qty * (i.f?.m2_per_pc || 0)
    o.rej += Number(i.rejected_qty)
    o.pass += Number(i.qc_pass || 0)
    o.b += Number(i.qc_b || 0)
    o.qcrej += Number(i.qc_reject || 0)
  }
  const output = Object.values(out).sort((a, b) => b.date.localeCompare(a.date) || a.shift.localeCompare(b.shift))
  const tot = output.reduce((t, o) => ({ good: t.good + o.good, m2: t.m2 + o.m2, rej: t.rej + o.rej }), { good: 0, m2: 0, rej: 0 })

  // 2. Per line stats
  const perLine = wip.map((s) => {
    const mv = moves.filter((m) => m.store_id === s.id)
    const m2 = output.filter((o) => o.line === s.id).reduce((n, o) => n + o.m2, 0)
    const used = -mv.filter((m) => m.ref_type === 'USE').reduce((n, m) => n + Number(m.qty), 0)
    return {
      s,
      m2,
      used,
      issued: mv.filter((m) => m.ref_type === 'ISSUE' && m.qty > 0).reduce((n, m) => n + Number(m.qty), 0),
      onLine: (wipNow || []).filter((r) => r.store_id === s.id).reduce((n, r) => n + Number(r.closing), 0),
    }
  })

  // 3. Variance summary totals
  const totalSystemQty = varianceList.reduce((sum, v) => sum + Number(v.system_qty || 0), 0)
  const totalActualQty = varianceList.reduce((sum, v) => sum + Number(v.actual_qty || 0), 0)
  const totalDiffQty = totalActualQty - totalSystemQty
  const totalVarianceSar = varianceList.reduce((sum, v) => {
    const diff = Number(v.actual_qty || 0) - Number(v.system_qty || 0)
    const cost = Number(v.m?.cost_price || 0)
    return sum + (diff * cost)
  }, 0)
  const overThresholdCount = varianceList.filter((v) => Math.abs(Number(v.diff_pct || 0)) > 5.0).length

  // 3b. Wastage / scrap per DPR, beside the RM it used: input (BOM vs actual = extra use) and output (scrap) apart.
  // KG only: film in M2 is neither weighed as scrap nor added to the kg used.
  const scrapList = scrapRes?.data || []
  const perDpr = {}
  const dprRow = (p) => (perDpr[p.id] ??= { id: p.id, date: p.prod_date, dpr: p.dpr_no, shift: p.shift, line: p.line, usedKg: 0, extraKg: 0, expKg: 0, scrapKg: 0, byType: {} })
  for (const v of varianceList) {
    if (v.uom !== 'KG' || !v.p) continue
    const r = dprRow(v.p)
    r.usedKg += Number(v.actual_qty || 0)
    r.extraKg += Number(v.actual_qty || 0) - Number(v.system_qty || 0)
  }
  for (const w of scrapList) {
    const r = dprRow(w.p)
    r.expKg += Number(w.expected_kg || 0)
    r.scrapKg += Number(w.actual_kg || 0)
    r.byType[w.scrap_type] = (r.byType[w.scrap_type] || 0) + Number(w.actual_kg || 0)
  }
  const scrapRows = Object.values(perDpr).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
  const st = scrapRows.reduce((t, r) => ({ used: t.used + r.usedKg, extra: t.extra + r.extraKg, exp: t.exp + r.expKg, scrap: t.scrap + r.scrapKg }), { used: 0, extra: 0, exp: 0, scrap: 0 })
  const scrapTypesUsed = Object.keys(SCRAP_TYPES).filter((t) => scrapRows.some((r) => r.byType[t]))
  const kg = (n) => qty(Math.round(n * 10) / 10)

  // 4. Day-wise consumption aggregation
  const dailyMap = {}

  // A. Output per day
  for (const it of items) {
    const d = it.productions?.prod_date
    if (!d) continue
    const dayObj = (dailyMap[d] ??= {
      date: d,
      dprs: new Set(),
      lines: new Set(),
      shifts: new Set(),
      goodPcs: 0,
      goodM2: 0,
      rejPcs: 0,
      topCoilKg: 0,
      bottomCoilKg: 0,
      coreKg: 0,
      adhesiveKg: 0,
      filmM2: 0,
      totalKg: 0,
      totalSar: 0,
      materials: [],
    })
    if (it.productions.dpr_no) dayObj.dprs.add(it.productions.dpr_no)
    if (it.productions.shift) dayObj.shifts.add(it.productions.shift)
    if (it.productions.line) dayObj.lines.add(storeLabel(it.productions.line))
    const gQty = Number(it.good_qty || 0)
    dayObj.goodPcs += gQty
    dayObj.goodM2 += gQty * Number(it.f?.m2_per_pc || 0)
    dayObj.rejPcs += Number(it.rejected_qty || 0)
  }

  // B. Raw material consumption per day
  for (const c of varianceList) {
    const d = c.p?.prod_date
    if (!d) continue
    const dayObj = (dailyMap[d] ??= {
      date: d,
      dprs: new Set(),
      lines: new Set(),
      shifts: new Set(),
      goodPcs: 0,
      goodM2: 0,
      rejPcs: 0,
      topCoilKg: 0,
      bottomCoilKg: 0,
      coreKg: 0,
      adhesiveKg: 0,
      filmM2: 0,
      totalKg: 0,
      totalSar: 0,
      materials: [],
    })
    if (c.p.dpr_no) dayObj.dprs.add(c.p.dpr_no)
    if (c.p.shift) dayObj.shifts.add(c.p.shift)
    if (c.p.line) dayObj.lines.add(storeLabel(c.p.line))

    const qtyVal = Number(c.actual_qty || 0)
    const cost = Number(c.m?.cost_price || 0)
    const sar = qtyVal * cost

    if (c.layer_type === 'TOP_COIL') dayObj.topCoilKg += qtyVal
    else if (c.layer_type === 'BOTTOM_COIL') dayObj.bottomCoilKg += qtyVal
    else if (c.layer_type === 'CORE') dayObj.coreKg += qtyVal
    else if (c.layer_type === 'ADHESIVE_FILM') dayObj.adhesiveKg += qtyVal
    else if (c.layer_type === 'MASKING_FILM') dayObj.filmM2 += qtyVal

    if (c.uom === 'KG') {
      dayObj.totalKg += qtyVal
    }
    dayObj.totalSar += sar

    dayObj.materials.push({
      id: c.id,
      layer_type: c.layer_type,
      name: c.m?.name || `Material #${c.material_id}`,
      code: c.m?.code || '',
      uom: c.uom,
      system_qty: Number(c.system_qty || 0),
      actual_qty: qtyVal,
      diff_qty: Number(c.diff_qty || 0),
      diff_pct: Number(c.diff_pct || 0),
      cost_price: cost,
      sar_val: sar,
      dpr_no: c.p.dpr_no,
      shift: c.p.shift,
      line: storeLabel(c.p.line),
    })
  }

  const dailyConsumption = Object.values(dailyMap)
    .map((d) => ({
      ...d,
      dprs: Array.from(d.dprs),
      lines: Array.from(d.lines),
      shifts: Array.from(d.shifts),
      kgPerM2: d.goodM2 > 0 && d.totalKg > 0 ? d.totalKg / d.goodM2 : 0,
    }))
    .sort((a, b) => b.date.localeCompare(a.date))

  const consumptionTotals = {
    totalKg: dailyConsumption.reduce((s, d) => s + d.totalKg, 0),
    topCoilKg: dailyConsumption.reduce((s, d) => s + d.topCoilKg, 0),
    bottomCoilKg: dailyConsumption.reduce((s, d) => s + d.bottomCoilKg, 0),
    coreKg: dailyConsumption.reduce((s, d) => s + d.coreKg, 0),
    adhesiveKg: dailyConsumption.reduce((s, d) => s + d.adhesiveKg, 0),
    filmM2: dailyConsumption.reduce((s, d) => s + d.filmM2, 0),
    goodM2: dailyConsumption.reduce((s, d) => s + d.goodM2, 0),
    goodPcs: dailyConsumption.reduce((s, d) => s + d.goodPcs, 0),
    totalSar: dailyConsumption.reduce((s, d) => s + d.totalSar, 0),
    avgKgPerM2:
      dailyConsumption.reduce((s, d) => s + d.goodM2, 0) > 0
        ? dailyConsumption.reduce((s, d) => s + d.totalKg, 0) / dailyConsumption.reduce((s, d) => s + d.goodM2, 0)
        : 0,
  }

  const baseHref = (p) => {
    const q = new URLSearchParams()
    if (p.tab) q.set('tab', p.tab)
    if (from) q.set('from', from)
    if (to) q.set('to', to)
    return `/production/reports?${q.toString()}`
  }

  return (
    <>
      <ProdTabs tab="reports" missing={missing} />

      {/* ── Sub Navigation Tabs ── */}
      <div className="card" style={{ marginBottom: 12, padding: '10px 16px' }}>
        <div className="d-flex jc-sb ai-c f-wrap gap-12">
          <nav className="tabs tabs-dynamic m-0" aria-label="Report Views">
            <IntentLink href={baseHref({ tab: 'output' })} className={`tab${subview === 'output' ? ' on' : ''}`}>
              <LinkBusy />
              <i className="ph ph-chart-bar" />
              <span>Output &amp; Yield</span>
            </IntentLink>

            <IntentLink href={baseHref({ tab: 'consumption' })} className={`tab${subview === 'consumption' ? ' on' : ''}`}>
              <LinkBusy />
              <i className="ph ph-calendar" />
              <span>Day-wise Consumption</span>
            </IntentLink>

            <IntentLink href={baseHref({ tab: 'variance' })} className={`tab${subview === 'variance' ? ' on' : ''}`}>
              <LinkBusy />
              <i className="ph ph-scales" />
              <span>Consumption Variance (BOM vs Actual)</span>
              {overThresholdCount > 0 && <span className="badge b-bad">{overThresholdCount} &gt;5%</span>}
            </IntentLink>

            <IntentLink href={baseHref({ tab: 'scrap' })} className={`tab${subview === 'scrap' ? ' on' : ''}`}>
              <LinkBusy />
              <i className="ph ph-recycle" />
              <span>Wastage &amp; Scrap</span>
            </IntentLink>
          </nav>

          <form className="page-head" action="/production/reports" style={{ margin: 0, padding: 0 }}>
            <input type="hidden" name="tab" value={subview} />
            <DateRange from={from} to={to} />
          </form>
        </div>
      </div>

      {/* ── VIEW 1: Output & Yield ── */}
      {subview === 'output' && (
        <>
          <div className="stats">
            <div className="stat"><div className="stat-n">{qty(tot.good)}</div><div className="stat-l">Good pcs</div></div>
            <div className="stat"><div className="stat-n">{money(tot.m2)}</div><div className="stat-l">Good M2</div></div>
            <div className="stat"><div className="stat-n co">{qty(tot.rej)}</div><div className="stat-l">Rejected on line</div></div>
            <div className="stat"><div className="stat-n">{pct(tot.rej, tot.good + tot.rej)}</div><div className="stat-l">Line rejection</div></div>
          </div>

          <div className="card">
            <div className="tbl-top"><h2 className="tbl-ttl"><i className="ph ph-chart-bar" />Output {day(from)} – {day(to)}</h2></div>
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr><th>Date</th><th>Shift</th><th>Line</th><th className="r">Good pcs</th><th className="r">Good M2</th><th className="r">Rejected</th><th className="r">Rejection</th><th className="r">QC pass / B / rej</th></tr></thead>
                <tbody>
                  {output.map((o) => (
                    <tr key={`${o.date}${o.shift}${o.line}`}>
                      <td className="nowrap">{day(o.date)}</td>
                      <td data-label="Shift">{SHIFTS[o.shift]}</td>
                      <td data-label="Line">{storeLabel(line[o.line])}</td>
                      <td className="num fw6" data-label="Good pcs">{qty(o.good)}</td>
                      <td className="num" data-label="Good M2">{money(o.m2)}</td>
                      <td className="num" data-label="Rejected">{qty(o.rej)}</td>
                      <td className="num" data-label="Rejection">{pct(o.rej, o.good + o.rej)}</td>
                      <td className="num" data-label="QC pass / B / rej">{qty(o.pass)} / {qty(o.b)} / {qty(o.qcrej)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!output.length && <div className="empty"><i className="ph ph-chart-bar" /><h3>No production in this period</h3><p>Pick other dates, or enter production first.</p></div>}
            </div>
          </div>

          <div className="card mt-20">
            <div className="tbl-top">
              <h2 className="tbl-ttl"><i className="ph ph-gauge" />Lines: RM issued vs used, and yield</h2>
              <span className="muted text-sm">Mixed units are added as they are (mostly KG). Yield = RM used ÷ good M2 made.</span>
            </div>
            <div className="tbl-wrap">
              <table className="tbl">
                <thead><tr><th>Line</th><th className="r">RM issued</th><th className="r">RM used</th><th className="r">On the line today</th><th className="r">Good M2</th><th className="r">RM per M2</th></tr></thead>
                <tbody>
                  {perLine.map((l) => (
                    <tr key={l.s.id}>
                      <td>{storeLabel(l.s)}</td>
                      <td className="num" data-label="RM issued">{qty(l.issued)}</td>
                      <td className="num" data-label="RM used">{qty(l.used)}</td>
                      <td className="num fw6" data-label="On the line today">{qty(l.onLine)}</td>
                      <td className="num" data-label="Good M2">{money(l.m2)}</td>
                      <td className="num" data-label="RM per M2">{l.m2 > 0 && l.used > 0 ? qty(Math.round((l.used / l.m2) * 1000) / 1000) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!perLine.length && <div className="empty"><i className="ph ph-gauge" /><h3>No production lines</h3><p>Add them as stores of type WIP under Settings → Stores.</p></div>}
            </div>
          </div>
        </>
      )}

      {/* ── VIEW 2: Day-wise Consumption (NEW) ── */}
      {subview === 'consumption' && (
        <DailyConsumptionTable
          days={dailyConsumption}
          totals={consumptionTotals}
          from={from}
          to={to}
        />
      )}

      {/* ── VIEW 3: Material Consumption Variance (BOM vs Actual) ── */}
      {subview === 'variance' && (
        <>
          <div className="stats">
            <div className="stat">
              <div className="stat-n">{qty(Math.round(totalSystemQty))}</div>
              <div className="stat-l">System BOM (KG/M²)</div>
            </div>
            <div className="stat">
              <div className="stat-n fw7">{qty(Math.round(totalActualQty))}</div>
              <div className="stat-l">Actual Confirmed (KG/M²)</div>
            </div>
            <div className="stat">
              <div className={`stat-n ${totalDiffQty > 0 ? 'co' : ''}`}>
                {totalDiffQty > 0 ? `+${qty(Math.round(totalDiffQty))}` : qty(Math.round(totalDiffQty))}
              </div>
              <div className="stat-l">Net Quantity Variance</div>
            </div>
            <div className="stat">
              <div className={`stat-n ${totalVarianceSar > 0 ? 'co' : ''}`}>
                {totalVarianceSar !== 0 ? `${money(totalVarianceSar)} SAR` : '0 SAR'}
              </div>
              <div className="stat-l">Variance Value (SAR)</div>
            </div>
          </div>

          <div className="card">
            <div className="tbl-top">
              <h2 className="tbl-ttl">
                <i className="ph ph-scales" />Material Consumption Variance {day(from)} – {day(to)}
                <span className="badge b-none">{varianceList.length} rows</span>
              </h2>
              <span className="muted text-sm">
                Red rows highlight variances greater than 5% with mandatory supervisor reasons
              </span>
            </div>

            <div className="tbl-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Date &amp; Shift</th>
                    <th>DPR No</th>
                    <th>Line</th>
                    <th>Layer</th>
                    <th>Material Used</th>
                    <th className="r">System BOM</th>
                    <th className="r">Actual Used</th>
                    <th className="r">Difference</th>
                    <th className="r">Value (SAR)</th>
                    <th>Reason / Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {varianceList.length === 0 ? (
                    <tr>
                      <td colSpan={10} style={{ textAlign: 'center', padding: '32px 16px' }} className="muted">
                        <i className="ph ph-receipt" style={{ fontSize: '1.5rem', display: 'block', marginBottom: 6 }} />
                        No material consumption records found in this period. Enter DPR reports to track variance.
                      </td>
                    </tr>
                  ) : (
                    varianceList.map((v) => {
                      const isOver = Math.abs(Number(v.diff_pct || 0)) > 5.0
                      const diffSign = Number(v.diff_qty || 0) > 0 ? '+' : ''
                      const cost = Number(v.m?.cost_price || 0)
                      const sarVal = Math.round(Number(v.diff_qty || 0) * cost * 100) / 100

                      return (
                        <tr key={v.id} style={isOver ? { background: 'color-mix(in srgb, var(--bad-bg) 50%, transparent)' } : undefined}>
                          <td className="nowrap">
                            <span className="fw6">{day(v.p?.prod_date)}</span>{' '}
                            <span className="muted text-xs">({SHIFTS[v.p?.shift] || v.p?.shift})</span>
                          </td>

                          <td data-label="DPR No">
                            <Link prefetch={false} href={`/production/dpr?view=${v.p?.id}`} className="font-mono fw6">
                              {v.p?.dpr_no}
                            </Link>
                          </td>

                          <td data-label="Line">{storeLabel(v.p?.line)}</td>

                          <td data-label="Layer">
                            <span className="badge b-none text-xs">{v.layer_type.replace('_', ' ')}</span>
                          </td>

                          <td data-label="Material Used">
                            <div className="mat-name">{v.m?.name || v.material_id}</div>
                            {v.m?.code && <div className="mat-sub">{v.m.code}</div>}
                            {v.sm?.code && v.sm.code !== v.m?.code && (
                              <div className="muted text-xs">Substituted for {v.sm.code}</div>
                            )}
                          </td>

                          <td className="num" data-label="System BOM">
                            <span className="fw6">{qty(v.system_qty)}</span>{' '}
                            <span className="muted text-xs">{v.uom}</span>
                          </td>

                          <td className="num fw7" data-label="Actual Used">
                            {qty(v.actual_qty)} <span className="muted text-xs">{v.uom}</span>
                          </td>

                          <td className="num" data-label="Difference">
                            <span
                              className={`badge ${
                                isOver
                                  ? 'b-bad'
                                  : Math.abs(Number(v.diff_pct || 0)) > 0.05
                                  ? 'b-warn'
                                  : 'b-none'
                              }`}
                              style={{ fontWeight: 600 }}
                            >
                              {diffSign}{Number(v.diff_pct || 0).toFixed(1)}%
                            </span>
                            <div className="muted text-xs mt-2">
                              {diffSign}{qty(v.diff_qty)} {v.uom}
                            </div>
                          </td>

                          <td className="num" data-label="Value (SAR)">
                            {sarVal !== 0 ? (
                              <span className={sarVal > 0 ? 'red fw6' : 'green fw6'}>
                                {sarVal > 0 ? `+${money(sarVal)}` : money(sarVal)}
                              </span>
                            ) : (
                              <span className="muted">—</span>
                            )}
                          </td>

                          <td data-label="Reason / Notes">
                            {v.reason ? (
                              <span style={isOver ? { color: 'var(--red)', fontWeight: 500 } : undefined}>
                                {v.reason}
                              </span>
                            ) : (
                              <span className="muted">—</span>
                            )}
                            {v.p?.by_name && <div className="muted text-xs">by {v.p.by_name}</div>}
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
      {/* ── VIEW 4: Wastage & scrap: RM used, extra use and scrap out, kept apart ── */}
      {subview === 'scrap' && (
        <>
          <div className="stats">
            <div className="stat"><div className="stat-n">{kg(st.used)}</div><div className="stat-l">RM used (KG)</div></div>
            <div className="stat">
              <div className={`stat-n ${st.extra > 0 ? 'co' : ''}`}>{st.extra > 0 ? '+' : ''}{kg(st.extra)}</div>
              <div className="stat-l">Extra RM use (actual − BOM, KG)</div>
            </div>
            <div className="stat"><div className="stat-n">{kg(st.scrap)}</div><div className="stat-l">Scrap out (KG) · BOM {kg(st.exp)}</div></div>
            <div className="stat"><div className="stat-n">{st.used > 0 ? pct(st.used - st.scrap, st.used) : '—'}</div><div className="stat-l">Material yield (RM used − scrap) ÷ RM used</div></div>
          </div>

          <div className="card">
            <div className="tbl-top">
              <h2 className="tbl-ttl"><i className="ph ph-recycle" />Wastage &amp; scrap per DPR {day(from)} – {day(to)}</h2>
              <a href={`/production/reports/export?kind=scrap&from=${from}&to=${to}`} className="btn btn-ghost btn-sm ic-only" title="Export CSV" aria-label="Export CSV"><i className="ph ph-download-simple" /><span>Export</span></a>
            </div>
            <div className="tbl-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Date</th><th>DPR</th><th>Line</th>
                    <th className="r">RM used</th><th className="r">Extra use</th>
                    {scrapTypesUsed.map((t) => <th key={t} className="r">{SCRAP_TYPES[t].label}</th>)}
                    <th className="r">Scrap out</th><th className="r">BOM scrap</th><th className="r">Scrap % of RM</th>
                  </tr>
                </thead>
                <tbody>
                  {scrapRows.map((r) => (
                    <tr key={r.id}>
                      <td className="nowrap">{day(r.date)}</td>
                      <td data-label="DPR"><Link prefetch={false} className="qno" href={`/production/dpr?view=${r.id}`}>{r.dpr}</Link></td>
                      <td data-label="Line">{storeLabel(r.line)}</td>
                      <td className="num" data-label="RM used">{kg(r.usedKg)}</td>
                      <td className={`num${r.extraKg > 0.05 ? ' red fw6' : ''}`} data-label="Extra use">{r.extraKg > 0 ? '+' : ''}{kg(r.extraKg)}</td>
                      {scrapTypesUsed.map((t) => <td key={t} className="num" data-label={SCRAP_TYPES[t].label}>{r.byType[t] ? kg(r.byType[t]) : <span className="muted">—</span>}</td>)}
                      <td className="num fw6" data-label="Scrap out">{r.scrapKg ? kg(r.scrapKg) : <span className="muted">not weighed</span>}</td>
                      <td className="num" data-label="BOM scrap">{r.expKg ? kg(r.expKg) : <span className="muted">—</span>}</td>
                      <td className="num" data-label="Scrap % of RM">{pct(r.scrapKg, r.usedKg)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!scrapRows.length && <div className="empty"><i className="ph ph-recycle" /><h3>No production in this period</h3><p>Scrap shows here once it is weighed on a DPR.</p></div>}
            </div>
          </div>
        </>
      )}
    </>
  )
}
