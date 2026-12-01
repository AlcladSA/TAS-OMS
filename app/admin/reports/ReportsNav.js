'use client'
import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { PLANT_GROUPS, REPORT_GROUPS } from '@/lib/reportList'
import { LinkBusy } from '../../ui'

// The report list beside every report. The chosen period (?from=&to=) follows from one report to the next.
export default function ReportsNav({ boss }) {
  const path = usePathname()
  const sp = useSearchParams()
  const tab = sp.get('tab') || 'output'
  const period = ['from', 'to'].filter((k) => sp.get(k)).map((k) => `${k}=${sp.get(k)}`).join('&')
  return (
    <nav className="rpt-nav" aria-label="Reports">
      {REPORT_GROUPS.filter(([group]) => boss || PLANT_GROUPS.includes(group)).map(([group, items]) => (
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
