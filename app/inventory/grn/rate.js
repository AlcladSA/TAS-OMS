import { money } from '@/lib/tas'

// Rate of a GRN line in the PO currency: the rate charged at receipt (migrate-038), else the PO rate.
// Shows the PO rate underneath when the two differ.
export function GrnRate({ it, cur }) {
  const po = it.pi?.rate
  const rate = it.rate ?? po
  if (rate == null) return <span className="muted">—</span>
  const changed = it.rate != null && po != null && Number(it.rate) !== Number(po)
  return (
    <>
      {cur && cur !== 'SAR' && <span className="muted text-xs">{cur} </span>}{money(rate)}
      {changed && <span className="mat-sub fw6" style={{ color: 'var(--warn-fg)' }}>PO {money(po)}</span>}
    </>
  )
}
