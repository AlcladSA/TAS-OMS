import { int } from '@/lib/tas'

// In stock cell of an order line: free FG pieces in the plant store against what is still to ship.
// Green = enough free stock for the balance, amber = some, red = none; the tooltip has the full position.
export function stockCell(fgPos, it, balance) {
  if (!fgPos) return <span className="muted" title="Set the FG store in Settings → Company → Approvals & Stock to see plant stock">—</span>
  const p = fgPos[it.fg_item_id] || { stock: 0, reserved: 0, free: 0, in_qc: 0, planned: 0 }
  if (balance <= 0) return <span className="muted">{int(p.stock)}</span>
  // Pieces already marked ready for this line are reserved for it: only the rest needs free stock.
  const need = Math.max(0, balance - (Number(it.ready_qty) || 0))
  const free = Math.max(0, p.free)
  const cls = free >= need ? 'b-ok' : free > 0 ? 'b-warn' : 'b-bad'
  const tip = [`${int(p.stock)} pcs in the FG store`, p.reserved > 0 && `${int(p.reserved)} reserved for orders`, `${int(free)} free`,
    p.in_qc > 0 && `${int(p.in_qc)} in QC`, p.planned > 0 && `${int(p.planned)} planned`, `${int(need)} still needed for this line`].filter(Boolean).join(' · ')
  return (
    <span title={tip}>
      <span className={`badge ${cls} text-xs`}>{need === 0 ? 'Reserved' : free >= need ? 'In stock' : free > 0 ? `${int(free)} free` : 'No stock'}</span>
      {p.stock > 0 && <span className="mat-sub">{int(p.stock)} in store{p.reserved > 0 ? ` · ${int(p.reserved)} reserved` : ''}</span>}
    </span>
  )
}
