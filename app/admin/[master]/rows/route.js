import { db, requireRole } from '@/lib/server'
import { MASTERS } from '@/lib/tas'

// Next batch of rows for a master list's continuous scroll, as a plain GET (same query as the page's first 50).
// Not a Server Action: router updates wait behind running actions (see orders/[id]/detail).
export async function GET(req, { params }) {
  const { master: table } = await params
  await requireRole('admin')
  const cfg = MASTERS[table]
  if (!cfg) return Response.json({ rows: [], hasMore: false, total: 0 }, { status: 404 })
  const sp = new URL(req.url).searchParams
  const offset = Math.max(0, Number(sp.get('offset')) || 0)
  const limit = Math.min(200, Math.max(1, Number(sp.get('limit')) || 50))
  const term = (sp.get('term') || '').trim()
  const sort = ['name', 'code'].includes(sp.get('sort')) ? sp.get('sort') : 'id' // same allow-list as the page
  const isCust = table === 'customers'
  const isStores = table === 'stores'
  const lines = isStores && sp.get('kind') === 'lines'

  let q = db().from(table).select(isCust ? '*, sp:profiles(full_name)' : '*', { count: 'exact' })
  if (isStores) q = lines ? q.eq('type', 'WIP') : q.neq('type', 'WIP')
  q = q.order(sort).order('id').range(offset, offset + limit - 1)
  if (term) q = q.ilike(cfg.search, `%${term}%`)

  const { data, count, error } = await q
  if (error) {
    console.error('master rows error:', error)
    return Response.json({ rows: [], hasMore: false, total: 0 }, { status: 500 })
  }
  const pick = (r) => ({
    ...Object.fromEntries(['id', ...cfg.cols, ...(isCust ? ['salesperson_id'] : [])].map((c) => [c, r[c] ?? null])),
    ...(isCust && { sp_name: r.sp?.full_name || null }),
  })
  const total = count ?? 0
  return Response.json({ rows: (data || []).map(pick), total, hasMore: offset + limit < total }, { headers: { 'Cache-Control': 'no-store' } })
}
