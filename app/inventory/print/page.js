import Link from 'next/link'
import { db, requireRole } from '@/lib/server'
import { getSettings } from '@/lib/settings'
import { dmy, money, qty } from '@/lib/tas'
import { PrintButton } from '../../ui'
import Slip from '../Slip'
import { poTotals } from '../po/poMoney'
import { resultText } from '../grn/qc'
import { qcSheets } from '../QcSheet'

// Standalone printable document for PO (?type=po&id=), GRN (+ QC reports, ?type=grn&id=) and QC reports only
// (?type=qc&id=<grn> or ?type=qc&po=<po id>: every checked GRN of the order).
// Renders cleanly inside DocView's iframe (?embed=1) as well as standalone in a browser tab.
export async function generateMetadata({ searchParams }) {
  const sp = await searchParams
  if (sp.type === 'qc') return { title: { absolute: 'QC report' } }
  if (!/^\d+$/.test(sp.id || '')) return { title: 'Document' }
  if (sp.type === 'po') {
    const { data } = await db().from('purchase_orders').select('po_no').eq('id', sp.id).maybeSingle()
    return { title: { absolute: data?.po_no || 'Purchase Order' } }
  }
  if (sp.type === 'grn') {
    const { data } = await db().from('grns').select('grn_no').eq('id', sp.id).maybeSingle()
    return { title: { absolute: data?.grn_no || 'Goods Receipt Note' } }
  }
  return { title: 'Document' }
}

export default async function InventoryPrint({ searchParams }) {
  await requireRole('manager')
  const sp = await searchParams
  const id = /^\d+$/.test(sp.id || '') ? Number(sp.id) : null
  const type = ['grn', 'po', 'qc'].includes(sp.type) ? sp.type : null

  if (!type || !(id || (type === 'qc' && /^\d+$/.test(sp.po || '')))) {
    return (
      <div className="empty">
        <i className="ph ph-file-dashed" />
        <h3>Document not found</h3>
        <Link prefetch={false} href="/inventory/po" className="btn btn-primary btn-sm">Back to RM Purchase</Link>
      </div>
    )
  }

  const s = await getSettings()

  if (type === 'po') {
    const { data: po } = await db().from('purchase_orders')
      .select('*, vendor:vendors(address, vat_no, mobile), plant:plants(name, address), items:po_items(*, m:materials(code, name, uom))')
      .eq('id', id).maybeSingle()
    if (!po) {
      return (
        <div className="empty">
          <i className="ph ph-file-dashed" />
          <h3>Purchase order not found</h3>
          <Link prefetch={false} href="/inventory/po" className="btn btn-primary btn-sm">Back to RM Purchase</Link>
        </div>
      )
    }
    po.items?.sort((a, b) => a.line_no - b.line_no)
    const t = poTotals(po)
    return (
      <>
        <div className="page-head no-print">
          <Link prefetch={false} href={`/inventory/po?view=${po.id}`} className="btn btn-ghost btn-sm"><i className="ph ph-arrow-left" />Back</Link>
          <div className="acts"><PrintButton docNo={po.po_no} /></div>
        </div>
        <div className="doc-scroll">
          <Slip
            s={s} fno="F.NO:-TAS/PUR/01" title="PURCHASE ORDER"
            meta={[['DATE', dmy(po.po_date)], ['PO NO.', po.po_no], ['PLANT', po.plant?.name || po.plant_code], ['PREPARED BY', po.created_by]]}
            party={[
              ['VENDOR', [po.vendor_name, po.vendor?.address, po.vendor?.vat_no && `VAT NO:- ${po.vendor.vat_no}`, po.vendor?.mobile && `CONTACT:- ${po.vendor.mobile}`]],
              ['DELIVER TO', [po.plant?.name || po.plant_code, po.plant?.address]],
            ]}
            heads={['MATERIAL', 'CODE', 'QTY', 'UOM', `RATE (${t.cur})`, 'VAT %', `AMOUNT (${t.cur})`]}
            rows={(po.items || []).map((i) => [i.m.name, i.m.code, qty(i.qty), i.m.uom, money(i.rate), `${Number(i.tax_pct) || 0}%`, money(i.qty * i.rate)])}
            foot={[
              ['SUBTOTAL', '', '', '', '', '', money(t.sub)],
              ['VAT', '', '', '', '', '', money(t.tax)],
              [`TOTAL (${t.cur})`, '', '', '', '', '', money(t.total)],
              ...(t.cur !== 'SAR' ? [[`IN SAR (1 ${t.cur} = ${t.fx} SAR)`, '', '', '', '', '', money(t.sar)]] : []),
            ]}
            notes={po.notes}
            signs={['Prepared By', `Approved By${po.status !== 'PENDING' && po.status !== 'REJECTED' && po.action_by ? ` (${po.action_by})` : ''}`]}
          />
        </div>
      </>
    )
  }

  // ?type=qc: only the QC sheets, of one GRN (id) or of every checked GRN of a PO (po).
  const poId = type === 'qc' && /^\d+$/.test(sp.po || '') ? Number(sp.po) : null
  const grnIds = poId
    ? ((await db().from('grns').select('id').eq('po_id', poId).eq('status', 'DONE').order('id')).data || []).map((g) => g.id)
    : [id]
  const [{ data: grnList }, checks, allBatches, forms] = await Promise.all([
    db().from('grns')
      .select('*, po:purchase_orders(id, po_no, vendor_name, vendor:vendors(address, vat_no, mobile)), store:stores(name, plant_code), items:grn_items(*, m:materials(code, name, uom, kind, thickness, width, qc_form))')
      .in('id', grnIds.length ? grnIds : [0]).order('id'),
    db().from('qc_checks').select('*').not('form', 'is', null).order('code').then((r) => (r.error ? null : r.data)),
    db().from('grn_batches').select('*, gi:grn_items!inner(grn_id)').in('gi.grn_id', grnIds.length ? grnIds : [0]).order('id').then((r) => (r.error ? [] : r.data)),
    db().from('qc_forms').select('*').then((r) => Object.fromEntries((r.data || []).map((x) => [x.code, x]))),
  ])
  const sheets = (g) => qcSheets(g, (allBatches || []).filter((b) => b.gi?.grn_id === g.id), checks, forms)

  if (type === 'qc') {
    const all = (grnList || []).flatMap(sheets)
    return (
      <>
        <div className="page-head no-print">
          <Link prefetch={false} href={poId ? `/inventory/po?view=${poId}` : `/inventory/po?tab=grn&view_grn=${id}`} className="btn btn-ghost btn-sm"><i className="ph ph-arrow-left" />Back</Link>
          <div className="acts"><PrintButton docNo={`QC ${grnList?.[0]?.po?.po_no || grnList?.[0]?.grn_no || ''}`} /></div>
        </div>
        <div className="doc-scroll">
          {all.length ? all : <div className="empty"><i className="ph ph-file-dashed" /><h3>No QC report yet</h3><p className="muted">It appears once the goods received on this order are checked.</p></div>}
        </div>
      </>
    )
  }

  const grn = grnList?.[0]
  const batches = (allBatches || []).filter((b) => b.gi?.grn_id === id)
  if (!grn) {
    return (
      <div className="empty">
        <i className="ph ph-file-dashed" />
        <h3>GRN not found</h3>
        <Link prefetch={false} href="/inventory/po?tab=grn" className="btn btn-primary btn-sm">Back to GRN</Link>
      </div>
    )
  }

  grn.items?.sort((a, b) => a.id - b.id)
  const qc = grn.status === 'DONE'
  const itemOf = Object.fromEntries((grn.items || []).map((i) => [i.id, i]))
  const checksOf = (i) => (checks || []).filter((c) => c.form === i?.m?.qc_form)

  const reports = sheets(grn)

  return (
    <>
      <div className="page-head no-print">
        <Link prefetch={false} href={`/inventory/po?tab=grn&view_grn=${grn.id}`} className="btn btn-ghost btn-sm"><i className="ph ph-arrow-left" />Back</Link>
        <div className="acts"><PrintButton docNo={grn.grn_no} /></div>
      </div>
      <div className="doc-scroll">
        <Slip
          s={s}
          fno="F.NO:-TAS/STR/01"
          title="GOODS RECEIPT NOTE"
          meta={[
            ['DATE', dmy(grn.grn_date)],
            ['GRN NO.', grn.grn_no],
            ['PO NO.', grn.po?.po_no],
            ['INVOICE NO.', grn.invoice_no],
          ]}
          party={[
            ['RECEIVED FROM', [grn.po?.vendor_name, grn.po?.vendor?.address, grn.po?.vendor?.vat_no && `VAT NO:- ${grn.po.vendor.vat_no}`]],
            ['RECEIVED INTO', [grn.store?.name, `Plant ${grn.store?.plant_code}`, `Received by ${grn.by_name}`]],
          ]}
          heads={batches.length ? ['MATERIAL', 'BATCH NO', 'SUPPLIER BATCH', 'UOM', 'RECEIVED', 'ACCEPTED', 'REJECTED'] : ['MATERIAL', 'CODE', 'UOM', 'RECEIVED', 'ACCEPTED', 'REJECTED']}
          rows={batches.length ? batches.map((b) => {
            const i = itemOf[b.grn_item_id]
            const res = resultText(checksOf(i), b.results)
            return [
              [i?.m?.name, res, b.reason && `Rejected: ${b.reason}`].filter(Boolean).join(' · '),
              b.batch_no, b.supplier_batch || '—', i?.m?.uom, qty(b.qty), qty(b.qty - b.rejected_qty), qty(b.rejected_qty),
            ]
          }) : (grn.items || []).map((i) => [
            i.qc_remarks ? `${i.m?.name} (${i.qc_remarks})` : i.m?.name,
            i.m?.code,
            i.m?.uom,
            qty(i.qty),
            qc ? qty(i.accepted_qty) : 'QC pending',
            qc ? qty(i.rejected_qty) : '',
          ])}
          notes={grn.notes}
          signs={['Store Incharge', `QC Inspector${grn.qc_by ? ` (${grn.qc_by})` : ''}`]}
        />
        {reports}
      </div>
    </>
  )
}
