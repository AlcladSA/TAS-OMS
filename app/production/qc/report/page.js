import Link from 'next/link'
import { db, requireRole } from '@/lib/server'
import { PrintButton } from '../../../ui'
import { Fm09Print } from '../../dpr/Fm09'

// FM/09 Online / Final Inspection Report of one production entry (?dpr=<id>), on its own: opened from FG QC and the
// DPR dialog (DocView iframe, ?embed=1) or printed standalone. Loads what the DPR dialog loads for its FM/09 card.
export async function generateMetadata({ searchParams }) {
  const id = (await searchParams).dpr
  const { data } = /^\d+$/.test(id || '') ? await db().from('productions').select('dpr_no').eq('id', id).maybeSingle() : { data: null }
  return { title: { absolute: data ? `QC ${data.dpr_no}` : 'QC report' } }
}

export default async function FgQcReport({ searchParams }) {
  await requireRole('plant')
  const id = (await searchParams).dpr
  const { data: dpr } = /^\d+$/.test(id || '')
    ? await db().from('productions')
      .select('*, line:stores(name, plant_code), items:production_items(*, f:fg_items(id, code, color_name, thickness, width, length)), consumptions:production_consumptions(material_id, layer_type)')
      .eq('id', id).maybeSingle()
    : { data: null }
  const missing = (
    <div className="empty">
      <i className="ph ph-file-dashed" />
      <h3>{dpr ? 'No inspection recorded yet' : 'Production entry not found'}</h3>
      <Link prefetch={false} href="/production/qc" className="btn btn-primary btn-sm">Back to QC</Link>
    </div>
  )
  if (!dpr) return missing

  const [{ data: used }, r, c, f] = await Promise.all([
    db().from('stock_moves').select('material_id, batch_no').eq('ref_type', 'USE').eq('ref_no', dpr.dpr_no),
    db().from('dpr_inspections').select('*, f:fg_items(code)').eq('production_id', dpr.id).order('id'),
    db().from('qc_checks').select('*').in('form', ['FG_ONLINE', 'FG_FINAL']).order('code'),
    db().from('qc_forms').select('*').in('code', ['FG_ONLINE', 'FG_FINAL']),
  ])
  if (r.error || !c.data?.length) return missing
  const insp = { readings: r.data || [], checks: c.data, forms: Object.fromEntries((f.data || []).map((x) => [x.code, x])) }

  return (
    <>
      <div className="page-head no-print">
        <Link prefetch={false} href={`/production/dpr?view=${dpr.id}`} className="btn btn-ghost btn-sm"><i className="ph ph-arrow-left" />Back</Link>
        <div className="acts"><PrintButton docNo={`QC ${dpr.dpr_no}`} /></div>
      </div>
      <div className="doc-scroll">
        <Fm09Print dpr={dpr} used={used} insp={insp} />
      </div>
    </>
  )
}
