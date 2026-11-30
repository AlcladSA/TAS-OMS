import Link from 'next/link'
import { db, requireRole } from '@/lib/server'
import { getSettings } from '@/lib/settings'
import { filmLevel, standardFor } from '@/lib/bom'
import { SHIFTS } from '@/lib/production'
import { dmy, int, splitName } from '@/lib/tas'
import { PrintButton } from '../../ui'

// ACP PRODUCTION PLAN, the company's sheet (A4 landscape): ?date=YYYY-MM-DD = every production order of that day (one
// product each) on one sheet, as the floor gets it; ?id= = one production order. One row per customer order line.
const SPF = { LOW: 'L', MEDIUM: 'M', HIGH: 'SH', 'SUPER HIGH SS10+': 'SS10+' } // protective film level as printed
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '')

export async function generateMetadata({ searchParams }) {
  const sp = await searchParams
  if (/^\d+$/.test(sp.id || '')) {
    const { data } = await db().from('production_plans').select('plan_no').eq('id', sp.id).maybeSingle()
    return { title: { absolute: data?.plan_no || 'Production plan' } }
  }
  return { title: { absolute: `Production plan ${isDay(sp.date) ? dmy(sp.date) : ''}` } }
}

export default async function PrintPlan({ searchParams }) {
  await requireRole('plant')
  const sp = await searchParams
  let q = db().from('production_plans')
    .select('id, plan_no, plan_date, shift, status, notes, line:stores(name), items:plan_items(id, qty, remark, f:fg_items(code, brand, grade, color_code, color_name, core, skin, width, length, thickness), o:orders(quote_no, customer_name))')
    .neq('status', 'CANCELLED').order('shift').order('id')
  if (/^\d+$/.test(sp.id || '')) q = q.eq('id', sp.id)
  else q = q.eq('plan_date', isDay(sp.date) ? sp.date : new Date().toISOString().slice(0, 10))
  const [{ data: plans }, s] = await Promise.all([q, getSettings()])
  const rows = (plans || []).flatMap((p) => (p.items || []).sort((a, b) => a.id - b.id).map((i) => ({ p, i })))
  const date = plans?.[0]?.plan_date || sp.date
  const skin = (f) => {
    const v = Number(f?.skin || standardFor(f || {})?.skin)
    return v ? `${v.toFixed(2)}/${v.toFixed(2)}` : ''
  }

  return (
    <>
      <div className="page-head no-print">
        <Link prefetch={false} href={sp.id ? `/production/order/${sp.id}` : '/production'} className="btn btn-ghost btn-sm"><i className="ph ph-arrow-left" />Back</Link>
        <div className="acts">
          <span className="muted text-sm print-hint">Print it for the floor, or save it as a PDF.</span>
          <PrintButton docNo={sp.id ? plans?.[0]?.plan_no : `Production plan ${dmy(date)}`} />
        </div>
      </div>
      {!rows.length ? (
        <div className="empty"><i className="ph ph-file-dashed" /><h3>No production orders for {dmy(date)}</h3><p>Pick another date on Production.</p></div>
      ) : (
        <div className="doc-scroll">
          <div className="pplan">
            <img className="lh" src={`/letterhead?v=${s.letterhead_v || 0}`} alt="" />
            <div className="pplan-head">
              <h1>ACP PRODUCTION PLAN</h1>
              <dl><dt>Plan Date</dt><dd>{dmy(date)}</dd>{sp.id && <><dt>Shift / Line</dt><dd>{SHIFTS[plans[0].shift]} · {plans[0].line?.name}</dd></>}</dl>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Sr. No.</th><th>Plan No.</th><th>Customer</th><th>Order No.</th><th>Color Code</th><th>Color Name</th>
                  <th>Size</th><th>AL Thick</th><th>Brand</th><th>SPF Tack</th><th>Core</th><th>Quantity Pcs</th><th>Remark</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ p, i }, n) => (
                  <tr key={i.id}>
                    <td>{n + 1}</td>
                    <td className="nw">{p.plan_no}</td>
                    <td>{i.o ? splitName(i.o.customer_name).en : 'Stock'}</td>
                    <td className="nw">{i.o?.quote_no || '—'}</td>
                    <td>{i.f?.color_code}</td>
                    <td>{i.f?.color_name}</td>
                    <td className="size">{i.f ? `${Number(i.f.width)}*${Number(i.f.length)}*${Number(i.f.thickness)} MM` : ''}</td>
                    <td>{skin(i.f)}</td>
                    <td>{i.f?.brand}</td>
                    <td>{SPF[filmLevel(i.f?.color_code)] || ''}</td>
                    <td>{i.f?.core}</td>
                    <td className="qty">{int(i.qty)}</td>
                    <td className="rmk">{i.remark || ''}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><th colSpan={11}>TOTAL</th><td className="qty">{int(rows.reduce((n, r) => n + Number(r.i.qty), 0))}</td><td /></tr></tfoot>
            </table>
            <div className="pplan-remark"><b>REMARK:</b> {(plans || []).filter((p) => p.notes).map((p) => `${p.plan_no}: ${p.notes}`).join(' · ')}</div>
            <div className="pplan-signs"><span>Prepared by</span><span>Production Manager</span><span>Shift Incharge</span></div>
          </div>
        </div>
      )}
    </>
  )
}
