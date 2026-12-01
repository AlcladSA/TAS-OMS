'use client'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { LinkBusy } from '../../ui'

// Every report in one list, grouped. Sales and operations reports live under /admin/reports,
// production ones are the views of /production/reports (?tab=).
const GROUPS = [
  ['Sales', [
    ['/admin/reports', 'Orders register', 'ph-file-text'],
    ['/admin/reports/salespeople', 'By salesperson', 'ph-user'],
    ['/admin/reports/customers', 'By customer', 'ph-storefront'],
  ]],
  ['Operations', [
    ['/admin/reports/waiting', 'Waiting times', 'ph-clock'],
    ['/admin/reports/dispatch', 'Dispatch register', 'ph-truck'],
  ]],
  ['Production', [
    ['/production/reports?tab=output', 'Output and yield', 'ph-chart-bar'],
    ['/production/reports?tab=consumption', 'Day-wise consumption', 'ph-calendar'],
    ['/production/reports?tab=variance', 'Consumption variance', 'ph-scales'],
    ['/production/reports?tab=scrap', 'Wastage and scrap', 'ph-recycle'],
  ]],
]

// The report list beside every report. The chosen period (?from=&to=) follows from one report to the next.
export default function ReportsNav({ boss }) {
  const path = usePathname()
  const sp = useSearchParams()
  const tab = sp.get('tab') || 'output'
  const period = ['from', 'to'].filter((k) => sp.get(k)).map((k) => `${k}=${sp.get(k)}`).join('&')
  return (
    <nav className="rpt-nav" aria-label="Reports">
      {GROUPS.filter(([group]) => boss || group === 'Production').map(([group, items]) => (
        <div key={group} className="rpt-nav-group">
          <h2>{group}</h2>
          {items.map(([href, label, icon]) => {
            const [base, q] = href.split('?')
            const on = path === base && (!q || q === `tab=${tab}`)
            return (
              <Link
                key={href}
                prefetch={false}
                href={period ? `${href}${q ? '&' : '?'}${period}` : href}
                className={on ? 'on' : undefined}
                aria-current={on ? 'page' : undefined}
              >
                <LinkBusy /><i className={`ph ${icon}`} />{label}
              </Link>
            )
          })}
        </div>
      ))}
    </nav>
  )
}
