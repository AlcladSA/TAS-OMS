import { notFound } from 'next/navigation'
import { requireRole } from '@/lib/server'
import { period } from '@/lib/reports'
import { TABLE_REPORTS } from '@/lib/tableReports'
import { day, int, money, qty } from '@/lib/tas'
import ReportsHead from '../ReportsHead'

export async function generateMetadata({ params }) {
  const r = TABLE_REPORTS[(await params).report]
  return { title: r ? `${r.title} · Reports` : 'Reports' }
}

// How each column type is written. null shows as a dash.
const show = (v, type) =>
  v === null || v === undefined || v === '' ? '—'
    : type === 'money' ? money(v) : type === 'int' ? int(v) : type === 'qty' ? qty(v) : type === 'pct' ? `${qty(v)}%` : type === 'date' ? day(v) : String(v)
const isNum = (t) => ['money', 'int', 'qty', 'pct'].includes(t)

// One page for every table report in lib/tableReports.js: figures on top, the table, a totals row.
export default async function TableReport({ params, searchParams }) {
  const key = (await params).report
  const r = TABLE_REPORTS[key]
  if (!r) notFound()
  await requireRole(...(r.roles || []), 'manager') // admin + manager, plus any role the report names
  const p = period(await searchParams)
  const { rows, facts = [] } = await r.load(p)
  const sums = r.cols.some((c) => c[3] === 'sum')

  return (
    <>
      <ReportsHead title={r.title} tab={key} p={p} periodless={r.periodless} note={r.note} csv={`/admin/reports/${key}/csv?${p.qs}`} />
      {facts.length > 0 && rows.length > 0 && (
        <div className="stats">
          {facts.map(([label, value, type, tone]) => (
            <div key={label} className="stat"><div className={`stat-n${tone === 'bad' && value ? ' cr' : ''}`}>{show(value, type)}</div><div className="stat-l">{label}</div></div>
          ))}
        </div>
      )}
      <div className="card">
        <div className="tbl-wrap">
          <table className="tbl">
            <thead>
              <tr>{r.cols.map(([k, label, type]) => <th key={k} className={isNum(type) ? 'r' : undefined}>{label}</th>)}</tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i} className={row.bad ? 'rpt-bad' : undefined}>
                  {r.cols.map(([k, label, type], c) => (
                    <td key={k} data-label={c ? label : undefined} className={isNum(type) ? 'num nowrap' : type === 'date' || /_no$/.test(k) ? `nowrap${c === 0 ? ' fw6' : ''}` : c === 0 ? 'fw6' : undefined}>{show(row[k], type)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
            {sums && rows.length > 0 && (
              <tfoot>
                <tr>
                  {r.cols.map(([k, , type, agg], c) => (
                    <td key={k} className={isNum(type) ? 'num nowrap fw7' : 'fw7'}>
                      {c === 0 ? `Total · ${int(rows.length)} ${rows.length === 1 ? 'row' : 'rows'}` : agg === 'sum' ? show(rows.reduce((t, row) => t + (Number(row[k]) || 0), 0), type) : ''}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
          {!rows.length && <div className="empty"><h3>{r.empty}</h3>{!r.periodless && <p>Pick a longer period from the date menu above.</p>}</div>}
        </div>
      </div>
    </>
  )
}
