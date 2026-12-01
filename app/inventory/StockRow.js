'use client'
import { Fragment, useState } from 'react'

// One stock row that opens to show its batches (detail) underneath; rows without batches don't open.
export default function StockRow({ first, children, detail, span, label }) {
  const [open, setOpen] = useState(false)
  const toggle = () => detail && setOpen((o) => !o)
  return (
    <Fragment>
      <tr className={detail ? `clickable${open ? ' grp' : ''}` : undefined} onClick={(e) => { if (!e.target.closest('a,button,dialog')) toggle() }}>
        <td className="nowrap">
          <div className="d-flex ai-c gap-8">
            {detail
              ? <button type="button" className="btn-caret" aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} batches of ${label}`}
                  onClick={(e) => { e.stopPropagation(); toggle() }}><i className={`ph ph-caret-${open ? 'down' : 'right'}`} /></button>
              : <span className="btn-caret" aria-hidden="true" style={{ visibility: 'hidden' }}><i className="ph ph-caret-right" /></span>}
            <span>{first}</span>
          </div>
        </td>
        {children}
      </tr>
      {open && (
        <tr className="expanded-row-details">
          <td colSpan={span} style={{ padding: '0 16px 12px 52px', background: 'var(--fill-2)' }}>{detail}</td>
        </tr>
      )}
    </Fragment>
  )
}
