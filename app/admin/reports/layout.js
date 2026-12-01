import { Suspense } from 'react'
import { requireRole } from '@/lib/server'
import ReportsNav from './ReportsNav'

// Reports have their own sidebar item, so their tab titles don't say "Settings".
export const metadata = { title: { default: 'Reports', template: '%s · TAS OS' } }

// The report list on the left, the chosen report on the right. Also wraps /production/reports.
export default async function ReportsLayout({ children }) {
  const me = await requireRole()
  const boss = ['admin', 'manager'].includes(me.role)
  return (
    <div className="rpt-shell">
      <Suspense fallback={<nav className="rpt-nav" aria-label="Reports" />}><ReportsNav boss={boss} /></Suspense>
      <div className="rpt-body">{children}</div>
    </div>
  )
}
