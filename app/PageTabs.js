import { IntentLink, LinkBusy } from './ui'

// Pages that share one sidebar link (Production, Stock, Reports) show these tabs at the top. on: the lit tab's href.
const GROUPS = {
  // One row of tabs per area: the shift steps (enter output, then check pieces) are tabs of Production too.
  production: [
    ['/production?view=need', '1. Plan', 'ph-list-checks'],
    ['/production', '2. Issue RM', 'ph-factory'],
    ['/production/dpr', '3. On the line', 'ph-clipboard-text'],
    ['/production/qc', '4. QC', 'ph-seal-check'],
    ['/production/history', 'Done', 'ph-clock-counter-clockwise'],
  ],
  stock: [
    ['/inventory', 'Raw material', 'ph-warehouse'],
    ['/production/fg', 'Finished goods', 'ph-stack'],
    ['/inventory/scrap', 'Rejects & scrap', 'ph-recycle'],
  ],
  reports: [
    ['/admin/reports', 'Sales', 'ph-chart-bar'],
    ['/production/reports', 'Production', 'ph-chart-line-up'],
  ],
}

// counts: { href: n } shows a red count on that tab (To make).
export default function PageTabs({ group, on, label, counts = {} }) {
  const tabs = GROUPS[group] || []
  return (
    <nav className="tabs sec-tabs" aria-label={label}>
      {tabs.map(([href, text, icon]) => {
        const isActive = href === on
        return (
          <IntentLink
            key={href}
            href={href}
            className={`tab${isActive ? ' on' : ''}`}
            aria-current={isActive ? 'page' : undefined}
          >
            <LinkBusy />
            <i className={`ph ${icon}`} />
            {text}
            {counts[href] > 0 && <span className="badge b-bad">{counts[href]}</span>}
          </IntentLink>
        )
      })}
    </nav>
  )
}
