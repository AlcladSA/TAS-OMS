import { notFound } from 'next/navigation'
import { requireRole } from '@/lib/server'
import { csvResponse, toCSV } from '@/lib/csv'
import { period } from '@/lib/reports'
import { TABLE_REPORTS } from '@/lib/tableReports'

// The same rows as the report on screen, as a CSV for Excel: /admin/reports/<report>/csv?from=&to=
export async function GET(request, { params }) {
  const key = (await params).report
  const r = TABLE_REPORTS[key]
  if (!r) notFound()
  await requireRole(...(r.roles || []), 'manager')
  const p = period(Object.fromEntries(new URL(request.url).searchParams))
  const { rows } = await r.load(p)
  return csvResponse(`${key}-${r.periodless ? p.to : `${p.from}-to-${p.to}`}`, toCSV(rows, r.cols.map(([k, label]) => [label, (row) => row[k] ?? ''])))
}
