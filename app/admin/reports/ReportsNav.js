'use client'
import Link from 'next/link'
import { useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { PLANT_GROUPS, REPORT_GROUPS } from '@/lib/reportList'
import { LinkBusy } from '../../ui'

// The report list beside every report. The chosen period (?from=&to=) follows from one report to the next.
export default function ReportsNav({ boss }) {
  const path = usePathname()
  const sp = useSearchParams()
  const tab = sp.get('tab') || 'output'
  const period = ['from', 'to'].filter((k) => sp.get(k)).map((k) => `${k}=${sp.get(k)}`).join('&')
  const isOn = (href) => {
    const [base, q] = href.split('?')
    return path === base && (!q || q === `tab=${tab}`)
  }
  const groups = REPORT_GROUPS.filter(([group]) => boss || PLANT_GROUPS.includes(group))
  // One group is open at a time, so twenty reports never need a scrollbar: the group of the report on screen,
  // or the one whose header was last pressed.
  const [picked, setPicked] = useState(null)
  const open = picked ?? groups.find(([, items]) => items.some(([href]) => isOn(href)))?.[0]
  return (
    <nav className="rpt-nav" aria-label="Reports">
      {groups.map(([group, items]) => (
        <div key={group} className={`rpt-nav-group${group === open ? '' : ' shut'}`}>
          <h2>
            <button type="button" aria-expanded={group === open} onClick={() => setPicked(group)}>
              {group}<span className="rpt-nav-n">{items.length}</span><i className="ph ph-caret-down" aria-hidden="true" />
            </button>
          </h2>
          <div className="rpt-nav-items">
            {items.map(([href, label, icon]) => {
              const on = isOn(href)
              return (
                <Link
                  key={href}
                  prefetch={false}
                  href={period ? `${href}${href.includes('?') ? '&' : '?'}${period}` : href}
                  className={on ? 'on' : undefined}
                  aria-current={on ? 'page' : undefined}
                >
                  <LinkBusy /><i className={`ph ${icon}`} />{label}
                </Link>
              )
            })}
          </div>
        </div>
      ))}
    </nav>
  )
}
