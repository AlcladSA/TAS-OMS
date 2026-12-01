import { db, requireRole } from '@/lib/server'
import { invMasters } from '@/lib/inventory'
import { getSettings } from '@/lib/settings'
import { IntentLink, LinkBusy } from '../../ui'
import InvTabs from '../InvTabs'
import IssueDialog from './IssueDialog'
import IssuesTable from './IssuesTable'

export async function generateMetadata({ searchParams }) {
  const sp = await searchParams
  if (/^\d+$/.test(sp.view || '')) {
    const { data } = await db().from('transfers').select('doc_no').eq('id', sp.view).maybeSingle()
    if (data?.doc_no) return { title: { absolute: data.doc_no } }
  }
  return { title: 'Outwards' }
}

const LIMIT = 200

export default async function Issues({ searchParams }) {
  const sp = await searchParams
  const term = String(sp.q || '').replace(/[,()*%]/g, '').trim()
  const viewId = /^\d+$/.test(sp.view || '') ? sp.view : null

  let q = db().from('transfers')
    .select('*, from:stores!from_store_id(name, plant_code), to:stores!to_store_id(name, plant_code), items:transfer_items(*, m:materials(code, name, uom))')
    .order('id', { ascending: false })
    .limit(LIMIT)

  const issueQuery = viewId
    ? db().from('transfers')
        .select('*, from:stores!from_store_id(name, plant_code), to:stores!to_store_id(name, plant_code), items:transfer_items(*, m:materials(code, name, uom))')
        .eq('id', viewId).maybeSingle()
    : Promise.resolve({ data: null })
  const settingsQuery = viewId ? getSettings() : Promise.resolve(null)

  const [, { missing }, { data: rows }, { data: viewIssue }, s] = await Promise.all([
    requireRole('manager'),
    invMasters(),
    q,
    issueQuery,
    settingsQuery,
  ])
  // The batches each line took (migrate-032 / 033): the issue's moves into the receiving store.
  if (viewIssue) {
    const { data: mv } = await db().from('stock_moves').select('material_id, batch_no, qty')
      .eq('ref_type', 'ISSUE').eq('ref_no', viewIssue.doc_no).eq('store_id', viewIssue.to_store_id).gt('qty', 0).order('id')
    viewIssue.batches = {}
    for (const m of mv || []) (viewIssue.batches[m.material_id] ??= []).push(m)
  }

  // Flatten into item-wise outward lines (newest issue first, then item id), filtering by doc_no, requested_by, or material.
  const t = term.toLowerCase()
  const itemRows = (rows || []).flatMap((tr) =>
    [...(tr.items || [])].sort((a, b) => a.id - b.id).map((it) => ({ ...it, transfer: tr }))
  ).filter((r) =>
    !t || `${r.transfer.doc_no || ''} ${r.transfer.requested_by || ''} ${r.m?.code || ''} ${r.m?.name || ''}`.toLowerCase().includes(t)
  )

  const list = { ...(term && { q: term }) }
  const listHref = `/inventory/issue${Object.keys(list).length ? `?${new URLSearchParams(list)}` : ''}`

  return (
    <>
      <InvTabs tab="issue" missing={missing} />
      <div className="card">
        <div className="tbl-top">
          <div className="d-flex ai-c gap-10 f-wrap">
            <IntentLink href="/inventory" className="btn btn-ghost btn-sm" title="Back to Raw material">
              <LinkBusy /><i className="ph ph-arrow-left" />Back
            </IntentLink>
            <h2 className="tbl-ttl">
              <i className="ph ph-arrows-left-right" />Outwards <span className="badge b-none">{itemRows.length}</span>
            </h2>
          </div>
          <div className="tbl-filters">
            <form className="sw">
              <i className="ph ph-magnifying-glass" />
              <input className="tsearch" name="q" defaultValue={term} placeholder="Issue no, material or requested by…" aria-label="Search outwards" />
            </form>
          </div>
        </div>

        <IssuesTable rows={itemRows} q={term} />
      </div>

      {viewIssue && (
        <IssueDialog
          issue={viewIssue}
          s={s}
          closeHref={listHref}
        />
      )}
    </>
  )
}
