'use client'
import { startTransition, useActionState, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { day, money, qty, today } from '@/lib/tas'
import { Combobox, LinkBusy, RouteDialog, UnsavedGuard } from '../../ui'
import { createGRN } from '../actions'

export default function NewGRNDialog({ pos = [], stores = [], selectedPoId, closeHref, list = {} }) {
  const [filter, setFilter] = useState('')
  const [invFile, setInvFile] = useState('')
  const [rates, setRates] = useState({}) // rate typed per PO line, only to show "changed from PO"
  const term = filter.trim().toLowerCase()

  const po = selectedPoId ? pos.find((p) => String(p.id) === String(selectedPoId)) : null

  const [state, formAction, pending] = useActionState(createGRN, null)
  const errRef = useRef(null)
  useEffect(() => {
    if (state?.error) errRef.current?.focus()
  }, [state])

  const handleSubmit = (e) => {
    e.preventDefault()
    const fd = new FormData(e.currentTarget)
    startTransition(() => formAction(fd))
  }

  // ── State A: Pick approved PO ──
  if (!po) {
    const filteredPos = pos.filter(
      (p) =>
        !term ||
        p.po_no.toLowerCase().includes(term) ||
        p.vendor_name.toLowerCase().includes(term) ||
        p.plant_code.toLowerCase().includes(term),
    )
    const receiveHref = (id) => `/inventory/po?${new URLSearchParams({ ...list, receive: String(id) })}`

    return (
      <RouteDialog
        icon="ph-truck"
        title="GRN"
        closeHref={closeHref}
      >
        {selectedPoId && (
          <div className="banner warn mb-16">
            <i className="ph ph-warning" />
            <span>That purchase order isn't approved and open, so goods can't be received on it. Pick an approved PO below:</span>
          </div>
        )}

        <div className="d-flex jc-sb ai-c mb-14 f-wrap gap-10">
          <span className="muted text-sm">Select an approved purchase order to receive incoming goods against.</span>
          {pos.length > 3 && (
            <div className="sw" style={{ margin: 0, minWidth: 240 }}>
              <i className="ph ph-magnifying-glass" />
              <input
                className="tsearch"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Search PO, vendor, plant…"
                aria-label="Filter purchase orders"
              />
            </div>
          )}
        </div>

        <div className="card">
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>PO No</th>
                  <th>Date</th>
                  <th>Plant</th>
                  <th>Vendor</th>
                  <th className="r">Pending lines</th>
                  <th className="r"><span className="sr-only">Action</span></th>
                </tr>
              </thead>
              <tbody>
                {filteredPos.map((p) => (
                  <tr key={p.id}>
                    <td className="nowrap">
                      <Link prefetch={false} className="qno" href={`/inventory/po?view=${p.id}`}>
                        {p.po_no}
                      </Link>
                    </td>
                    <td className="nowrap" data-label="Date">{day(p.po_date)}</td>
                    <td data-label="Plant">{p.plant_code}</td>
                    <td className="fw6" data-label="Vendor"><bdi>{p.vendor_name}</bdi></td>
                    <td className="num fw6" data-label="Pending lines">
                      {p.items?.filter((i) => i.pending_qty > 0).length ?? 0}
                    </td>
                    <td className="r" data-label="">
                      <Link prefetch={false} className="btn btn-primary btn-sm" href={receiveHref(p.id)} scroll={false}>
                        <LinkBusy /><i className="ph ph-plus" />Receive
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!filteredPos.length && (
              <div className="empty">
                <i className="ph ph-truck" />
                <h3>{term ? 'No matching purchase orders' : 'No approved POs'}</h3>
                <p>{term ? `Nothing matches “${filter}”.` : 'A purchase order must be approved by an admin before goods can be received on it.'}</p>
              </div>
            )}
          </div>
        </div>
      </RouteDialog>
    )
  }

  // ── State B: Fill GRN for selected PO ──
  const items = [...(po.items || [])].sort((a, b) => a.line_no - b.line_no)
  const plantStores = stores.filter((s) => s.plant_code === po.plant_code)
  const rm = plantStores.filter((s) => s.type === 'RM')
  const pickPOHref = `/inventory/po?${new URLSearchParams({ ...list, receive: '1' })}`

  const fillAllPending = () => {
    items.forEach((i) => {
      const el = document.getElementById(`qty_${i.id}`)
      if (el && !el.disabled) {
        el.value = Math.max(0, i.pending_qty)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }
    })
  }

  const dialogHeader = (
    <div className="d-flex jc-sb ai-c mt-8 f-wrap gap-10">
      <div className="d-flex ai-c gap-8 f-wrap">
        <span className="badge b-info fw6">{po.po_no}</span>
        <span className="fw6 text-sm"><bdi>{po.vendor_name}</bdi></span>
        <span className="badge b-none">Plant {po.plant_code}</span>
        <span className="muted text-xs">· PO date {day(po.po_date)}</span>
      </div>
      <Link prefetch={false} href={pickPOHref} scroll={false} className="btn btn-ghost btn-sm">
        <i className="ph ph-arrow-left" />Change PO
      </Link>
    </div>
  )

  const footer = (
    <button
      type="submit"
      form="grn-form"
      className="btn btn-primary"
      disabled={pending}
    >
      {pending ? <span className="spin" /> : <i className="ph ph-check" />}
      {pending ? 'Saving…' : 'Save what arrived'}
    </button>
  )

  return (
    <RouteDialog
      icon="ph-truck"
      title="GRN"
      header={dialogHeader}
      footer={footer}
      closeHref={closeHref}
    >
      <form id="grn-form" onSubmit={handleSubmit}>
        <UnsavedGuard />
        <input type="hidden" name="po" value={po.id} />

        {state?.error && (
          <div ref={errRef} tabIndex={-1} role="alert" className="banner error shake mb-14">
            <i className="ph ph-warning-circle" />
            <span><b>Not saved.</b> {state.error}</span>
          </div>
        )}

        <section className="fsec compact">
          <h2 className="fsec-ttl"><i className="ph ph-info" />Receipt Details</h2>
          <div className="grn-header-row">
            <div className="fg">
              <label htmlFor="store">Into store <span className="req">*</span></label>
              <Combobox
                id="store"
                name="store"
                defaultValue={rm.length === 1 ? String(rm[0].id) : ''}
                placeholder="Search or select store…"
                required
                requiredMsg="Choose a store."
                wide
                options={plantStores.map((s) => ({
                  value: String(s.id),
                  label: s.name,
                  badge: s.type,
                  sub: `Plant ${s.plant_code}`,
                }))}
              />
            </div>
            <div className="fg">
              <label htmlFor="date">Received on <span className="req">*</span></label>
              <input id="date" name="date" type="date" defaultValue={today()} max={today()} required />
            </div>
            <div className="fg">
              <label htmlFor="invoice_no">Vendor invoice / DN no.</label>
              <input id="invoice_no" name="invoice_no" placeholder="Invoice or delivery note…" />
            </div>
            <div className="fg">
              <label htmlFor="notes">Notes</label>
              <input id="notes" name="notes" placeholder="Vehicle no, remarks…" />
            </div>
            <div className="fg">
              <label htmlFor="invoice_file">Invoice file</label>
              <label className="btn btn-ghost btn-sm grn-file" title={invFile || 'Attach the vendor invoice (PDF or photo, up to 3.5 MB)'}>
                <i className="ph ph-paperclip" />
                <span className="grn-file-name">{invFile || 'Upload invoice'}</span>
                <input
                  id="invoice_file"
                  name="invoice_file"
                  type="file"
                  accept="application/pdf,image/*"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files[0]
                    // Server actions accept 4 MB in all (next.config.mjs); keep room for the rest of the form.
                    e.target.setCustomValidity(f && f.size > 3.5 * 1048576 ? `This file is ${(f.size / 1048576).toFixed(1)} MB; the limit is 3.5 MB.` : '')
                    e.target.reportValidity()
                    setInvFile(f?.name || '')
                  }}
                />
              </label>
            </div>
          </div>
          {!plantStores.length && (
            <p className="red text-sm mt-10">
              Plant {po.plant_code} has no store yet: add one under Settings → Stores.
            </p>
          )}
        </section>

        <div className="card">
          <div className="tbl-top">
            <div>
              <h2 className="tbl-ttl"><i className="ph ph-package" />Received quantity</h2>
              <span className="muted text-sm">Up to 2% over pending is accepted. Leave blank if nothing came. Change the rate if the invoice price differs from the PO.</span>
            </div>
            {items.some((i) => i.pending_qty > 0) && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={fillAllPending}>
                <i className="ph ph-check-double" />Fill all pending
              </button>
            )}
          </div>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Material</th>
                  <th className="r" style={{ width: 140 }}>Ordered</th>
                  <th className="r" style={{ width: 140 }}>Pending</th>
                  <th className="r" style={{ width: 170 }}>Received now</th>
                  <th className="r" style={{ width: 170 }} title="Price actually charged; change it if the invoice differs from the PO">Rate ({po.currency || 'SAR'})</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => {
                  const maxAllowed = Math.max(0, i.qty * 1.02 - i.received_qty)
                  const isClosed = maxAllowed <= 0
                  return (
                    <tr key={i.id}>
                      <td data-label="Material">
                        <span className="mat-name">{i.m?.name}</span>
                        <span className="mat-sub">{i.m?.code}</span>
                      </td>
                      <td className="num nowrap" data-label="Ordered">
                        {qty(i.qty)} <span className="muted text-xs">{i.m?.uom}</span>
                      </td>
                      <td className="num fw6 nowrap" data-label="Pending">
                        {qty(Math.max(0, i.pending_qty))} <span className="muted text-xs">{i.m?.uom}</span>
                      </td>
                      <td className="r" data-label="Received now">
                        <input type="hidden" name="po_item" value={i.id} />
                        <div className="d-iflex ai-c gap-6 jc-e">
                          <input
                            id={`qty_${i.id}`}
                            className="qty"
                            style={{ width: 110, textAlign: 'right' }}
                            name={`qty_${i.id}`}
                            type="number"
                            inputMode="decimal"
                            step="any"
                            min={0}
                            max={maxAllowed}
                            disabled={isClosed}
                            placeholder={isClosed ? 'Complete' : '0'}
                            aria-label={`Received ${i.m?.name}`}
                          />
                          <span className="muted text-xs" style={{ minWidth: 24, textAlign: 'left' }}>{i.m?.uom}</span>
                        </div>
                      </td>
                      <td className="r" data-label={`Rate (${po.currency || 'SAR'})`}>
                        <input
                          name={`rate_${i.id}`}
                          className="qty"
                          style={{ width: 110, textAlign: 'right' }}
                          type="number"
                          inputMode="decimal"
                          step="any"
                          min={0}
                          defaultValue={i.rate}
                          disabled={isClosed}
                          onChange={(e) => setRates((r) => ({ ...r, [i.id]: e.target.value }))}
                          aria-label={`Rate ${i.m?.name}`}
                        />
                        {rates[i.id] != null && rates[i.id] !== '' && Number(rates[i.id]) !== Number(i.rate) && (
                          <span className="mat-sub fw6" style={{ color: 'var(--warn-fg)' }}>Changed from PO {money(i.rate)}</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      </form>
    </RouteDialog>
  )
}
