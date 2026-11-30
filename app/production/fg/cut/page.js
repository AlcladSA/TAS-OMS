import { db, requireRole, rpcAll } from '@/lib/server'
import { invMasters, storeLabel } from '@/lib/inventory'
import { fgItems, prodMissing } from '@/lib/production'
import { day, money, qty, today } from '@/lib/tas'
import { cutFg } from '../../actions'
import ProdTabs from '../../ProdTabs'
import PageHelp from '../../../PageHelp'
import CutForm from './CutForm'

export const metadata = { title: 'Cut B-grade to Size' }

// B-grade sheets cut to another size (migrate-028): the form, and every cut so far.
export default async function CutPage() {
  const [, missing, { stores }, items, { data: stock }, { data: cuts, error }, { data: opt }] = await Promise.all([
    requireRole('manager'), prodMissing(), invMasters(), fgItems(),
    rpcAll('fg_stock_summary', { p_from: today(), p_to: today(), p_store: null }),
    db().from('fg_cuts').select('*, s:stores(name), a:fg_items!from_item_id(code), b:fg_items!to_item_id(code, b_grade)').order('id', { ascending: false }).limit(100),
    db().rpc('item_options'),
  ])
  const byId = Object.fromEntries(items.map((f) => [f.id, f]))
  const sheets = (stock || []).filter((r) => r.b_grade && Number(r.closing) > 0 && byId[r.fg_item_id]).map((r) => {
    const f = byId[r.fg_item_id]
    return { store: r.store_id, id: f.id, code: f.code, color: f.color_name, width: Number(f.width), length: Number(f.length), m2: Number(f.m2_per_pc), stock: Number(r.closing), grade: f.grade }
  })
  const fgStores = stores.filter((s) => s.type === 'FG').map((s) => ({ id: s.id, label: storeLabel(s) }))

  return (
    <>
      <ProdTabs tab="fg" missing={missing} />
      <PageHelp page="fg-cut" />
      {error && <div className="banner error"><i className="ph ph-warning-circle" /><span>Run <b>migrate-028.sql</b> in Supabase first: B-grade can be cut to size from then on.</span></div>}
      <div className="card mb-16">
        <CutForm action={cutFg} stores={fgStores} sheets={sheets} widths={opt?.width || []} lengths={opt?.length || []} />
      </div>
      <div className="card">
        <div className="tbl-top"><h2 className="tbl-ttl"><i className="ph ph-clock-counter-clockwise" />Cuts <span className="badge b-none">{cuts?.length ?? 0}</span></h2></div>
        <div className="tbl-wrap">
          <table className="tbl">
            <thead><tr><th>No</th><th>Date</th><th>From (B-grade)</th><th className="r">Sheets</th><th>To</th><th className="r">Pieces</th><th className="r">Offcut</th><th>By</th></tr></thead>
            <tbody>
              {cuts?.length ? cuts.map((c) => (
                <tr key={c.id}>
                  <td className="fw6 nowrap" data-label="No">{c.doc_no}</td>
                  <td className="nowrap" data-label="Date">{day(c.cut_date)}</td>
                  <td data-label="From (B-grade)"><span className="mat-name">{c.a?.code}</span><span className="mat-sub">{c.s?.name}</span></td>
                  <td className="num" data-label="Sheets">{qty(c.sheets)}</td>
                  <td data-label="To"><span className="mat-name">{c.b?.code}</span><span className="mat-sub">{c.b?.b_grade ? 'Still B-grade' : 'A-grade'}{c.note ? ` · ${c.note}` : ''}</span></td>
                  <td className="num fw6" data-label="Pieces">{qty(c.pieces)}</td>
                  <td className="num" data-label="Offcut">{Number(c.offcut_m2) ? `${money(c.offcut_m2)} m²` : <span className="muted">—</span>}</td>
                  <td className="muted" data-label="By">{c.by_name}</td>
                </tr>
              )) : <tr><td colSpan={8} className="muted">No cuts yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  )
}
