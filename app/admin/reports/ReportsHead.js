import { day } from '@/lib/tas'
import { DateRange } from '../../ui'
import DriveSyncButton from '../../DriveSyncButton'

const TITLES = { '': 'Orders register', salespeople: 'By salesperson', customers: 'By customer', waiting: 'Waiting times', dispatch: 'Dispatch register' }

// The report's name, the period every report shares, and this report's downloads. periodless: the report ignores dates.
export default function ReportsHead({ tab, p, exports = [], periodless }) {
  const base = `/admin/reports${tab ? `/${tab}` : ''}`
  return (
    <div className="reports-bar">
      <div>
        <h1 className="rpt-title">{TITLES[tab]}</h1>
        <div className="rpt-period">{periodless ? 'As of now' : p.from === p.to ? day(p.from) : `${day(p.from)} to ${day(p.to)}`}</div>
      </div>
      <div className="reports-bar-acts">
        {periodless ? (
          <span className="sub text-sm">Live: what is waiting right now, whatever the period.</span>
        ) : (
          <form action={base} className="reports-dr-form">
            <DateRange from={p.from} to={p.to} />
          </form>
        )}
        {exports.length > 0 && (
          <details className="dl-menu q-menu">
            <summary className="btn btn-ghost btn-sm">
              <i className="ph ph-download-simple" />
              <span className="q-label">Export</span>
              <i className="ph ph-caret-down q-caret" />
            </summary>
            <div className="dl-list">
              {exports.map(([k, l]) => (
                <a key={k} className="dl-item" href={`/admin/export/${k}?${p.qs}`}><i className="ph ph-file-csv" />{l}</a>
              ))}
              <div style={{ borderTop: '1px solid var(--border)', margin: '4px 0' }} />
              <div style={{ padding: '4px 6px' }}>
                <DriveSyncButton label="Sync to Drive" />
              </div>
            </div>
          </details>
        )}
      </div>
    </div>
  )
}

// Horizontal bar for a value against the largest in the table.
export const Bar = ({ v, max }) => (
  <div className="bar" style={{ width: `${Math.max(2, (v / Math.max(1, max)) * 100)}%` }} />
)
