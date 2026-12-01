'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { LinkBusy } from '../ui'

// Settings areas: related pages share one tab and show as sub-tabs under it (the pages themselves are unchanged).
const ADMIN_NAV = [
  { label: 'Company', icon: 'ph-gear', pages: [['/admin/settings', 'Company']] },
  { label: 'Customers & vendors', icon: 'ph-buildings', pages: [['/admin/customers', 'Customers'], ['/admin/vendors', 'Vendors']] },
  { label: 'Products & BOM', icon: 'ph-cube', pages: [['/admin/items', 'Items'], ['/admin/bom', 'BOM & Recipes']] },
  { label: 'Materials', icon: 'ph-package', pages: [['/admin/materials', 'Materials']] },
  { label: 'Plants & stores', icon: 'ph-factory', pages: [['/admin/plants', 'Plants'], ['/admin/stores', 'Stores & Lines']] },
  { label: 'QC formats', icon: 'ph-clipboard-text', pages: [['/admin/qc_forms', 'Formats'], ['/admin/qc_checks', 'Checks']] },
  { label: 'Users & activity', icon: 'ph-users-three', pages: [['/admin/users', 'Users'], ['/admin/activity', 'Activity Log']] },
]

const MANAGER_NAV = [
  { label: 'BOM & Recipes', icon: 'ph-receipt', pages: [['/admin/bom', 'BOM & Recipes']] },
]

const isOn = (pathname, href) => pathname === href || (href !== '/admin/settings' && pathname.startsWith(href))

export default function SettingsShell({ role, children }) {
  const pathname = usePathname()

  // /admin/reports is a top-level section with its own layout/tabs, not Settings
  if (pathname.startsWith('/admin/reports')) {
    return <>{children}</>
  }

  const navItems = role === 'manager' ? MANAGER_NAV : ADMIN_NAV
  const group = navItems.find((g) => g.pages.some(([href]) => isOn(pathname, href)))

  // One row of tabs, the same as every other area: no second sidebar eating the table's width.
  return (
    <>
      <nav className="tabs settings-tabs" aria-label="Settings">
        {navItems.map((g) => {
          const isActive = g === group
          return (
            <Link key={g.label} href={g.pages[0][0]} className={`tab${isActive ? ' on' : ''}`} aria-current={isActive ? 'page' : undefined}>
              <LinkBusy />
              <i className={`ph ${g.icon}`} />{g.label}
            </Link>
          )
        })}
      </nav>
      {group?.pages.length > 1 && (
        <nav className="tabs sec-tabs settings-sub" aria-label={group.label}>
          {group.pages.map(([href, label]) => {
            const on = isOn(pathname, href)
            return (
              <Link key={href} href={href} className={`tab${on ? ' on' : ''}`} aria-current={on ? 'page' : undefined}>
                <LinkBusy />{label}
              </Link>
            )
          })}
        </nav>
      )}
      {children}
    </>
  )
}
