'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { money, plural, qty } from '@/lib/tas'
import { LinkBusy } from '../ui'

// "To make" table: let planners select one or multiple rows and club them into one production plan,
// or create an order for a single product row directly.
export default function NeedsTable({ rows, canPlan, params = {} }) {
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const rowSig = rows.map((r) => `${r.fg_item_id}:${r.short}`).join(',')

  useEffect(() => {
    setSelectedIds(new Set())
  }, [rowSig])

  const allOn = rows.length > 0 && rows.every((r) => selectedIds.has(r.fg_item_id))
  const toggleAll = () => setSelectedIds(allOn ? new Set() : new Set(rows.map((r) => r.fg_item_id)))
  const toggle = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const hrefOf = (over) => `/production?${new URLSearchParams({ ...params, ...over })}`
  const selectedRows = rows.filter((r) => selectedIds.has(r.fg_item_id))
  const selPcs = selectedRows.reduce((n, r) => n + (r.short > 0 ? r.short : r.need), 0)
  const selM2 = selectedRows.reduce((n, r) => n + (r.short > 0 ? r.short : r.need) * (Number(r.f?.m2_per_pc) || 0), 0)

  if (!rows.length) {
    return (
      <div className="tbl-wrap">
        <div className="empty">
          <i className="ph ph-check-circle" />
          <h3>Nothing to make</h3>
          <p>Every approved order is covered by stock, a production order or pieces being checked. Use All to see every open order.</p>
        </div>
      </div>
    )
  }

  return (
    <>
      {canPlan && selectedRows.length > 0 && (
        <div className="sel-bar" role="region" aria-label="Selected products">
          <div className="row">
            <span className="badge b-teal sel-count">
              <i className="ph ph-check-square" /> {plural(selectedRows.length, 'product')} selected · {qty(selPcs)} pcs · {money(selM2)} M2
            </span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedIds(new Set())}>
              Clear selection
            </button>
          </div>
          <Link
            prefetch={false}
            href={hrefOf({ new: selectedRows.map((r) => r.fg_item_id).join(',') })}
            scroll={false}
            className="btn btn-primary btn-sm"
          >
            <LinkBusy /><i className="ph ph-calendar-check" />Make production plan
          </Link>
        </div>
      )}

      <div className="tbl-wrap">
        <table className="tbl">
          <thead>
            <tr>
              {canPlan && (
                <th className="c-sel">
                  <input type="checkbox" aria-label="Select all products" checked={allOn} onChange={toggleAll} />
                </th>
              )}
              <th>Product</th>
              <th>Orders</th>
              <th className="r">Orders need</th>
              <th className="r">In stock</th>
              <th className="r">In production</th>
              <th className="r">Being checked</th>
              <th className="r">Still to make</th>
              <th className="r"><span className="sr-only">Plan</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const isSelected = selectedIds.has(r.fg_item_id)
              return (
                <tr key={r.fg_item_id} className={isSelected ? 'selected' : undefined}>
                  {canPlan && (
                    <td className="c-sel" data-label="Select">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggle(r.fg_item_id)}
                        aria-label={`Select ${r.f?.code || 'product'}`}
                      />
                    </td>
                  )}
                  <td data-label="Product">
                    <span className="mat-name">{r.f?.code}</span>
                    <span className="mat-sub">{[r.f?.color_name, `${money(r.f?.m2_per_pc)} M2 / pc`].filter(Boolean).join(' · ')}</span>
                  </td>
                  <td className="text-sm" data-label="Orders">{[...new Set(r.lines.map((l) => l.quote_no))].join(', ') || <span className="muted">—</span>}</td>
                  <td className="num" data-label="Orders need">{qty(r.need)}</td>
                  <td className="num" data-label="In stock">{qty(Math.max(0, r.free))}</td>
                  <td className="num" data-label="In production">{r.planned ? qty(r.planned) : <span className="muted">0</span>}</td>
                  <td className="num" data-label="Being checked">{r.in_qc ? qty(r.in_qc) : <span className="muted">0</span>}</td>
                  <td className={`num fw6${r.short ? ' red' : ''}`} data-label="Still to make">{qty(r.short)}<span className="mat-sub">{money(r.short * (r.f?.m2_per_pc || 0))} M2</span></td>
                  <td className="r" data-label="">
                    {canPlan && (
                      <Link prefetch={false} href={hrefOf({ new: r.fg_item_id })} scroll={false} className={`btn btn-sm ${r.short > 0 ? 'btn-primary' : 'btn-ghost'}`} title="Create production order">
                        <LinkBusy /><i className="ph ph-calendar-plus" />Create order
                      </Link>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </>
  )
}
