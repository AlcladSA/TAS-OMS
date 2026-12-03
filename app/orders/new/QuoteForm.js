'use client'
import { startTransition, useActionState, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { createQuote, quickAddCustomer, updateOrder } from '../actions'
import { calcM2, day, describe, lineTotal, money, plural, today, totals, vatPct } from '@/lib/tas'
import { Combobox, Modal, UnsavedGuard, useModalClose } from '../../ui'
import { CURRENCIES, FX_FIXED } from '../../inventory/po/poMoney'

const PICKS = ['brand', 'color_code', 'grade', 'core', 'skin', 'width', 'length', 'thickness']
const LABELS = { grade: 'Grade', core: 'Core', skin: 'Al skin', width: 'Width', length: 'Length', thickness: 'Thickness' }
// fg: the picked finished good; custom: the line is built field by field (FG not in the list). Neither is posted.
const blank = () => ({ fg: '', custom: false, brand: '', color_code: '', grade: '', core: '', skin: '', width: '', length: '', thickness: '', b_grade: false, qty: '', price: '' })
const str = (v) => (v == null ? '' : String(v))
const fgName = (f) => (f.color_name && !f.code.includes(f.color_name) ? `${f.code} · ${f.color_name}` : f.code)

// Read-only values are shown as text, so they don't look like fields you can type in.
const Ro = ({ label, value, span2 }) => (
  <div className={`fg${span2 ? ' span2' : ''}`}><span className="lbl">{label}</span><div className="ro plain">{value || <span className="muted">—</span>}</div></div>
)
// Phone keyboards: sizes get the number pad, thicknesses a decimal pad.
const INPUT_MODE = { width: 'numeric', length: 'numeric', thickness: 'decimal', skin: 'decimal' }

// New quotation, or (edit set) an admin correcting an existing order: edit = { id, quote_no, quote_date, vat_rate }.
// Lines of an edited order carry id, plus min (already dispatched) and locked (on a DO, can't be removed).
const NEW_CUST = [['name', 'Customer name', 'full'], ['mobile', 'Mobile'], ['email', 'Email'], ['vat_no', 'VAT no'], ['cr_no', 'CR no'], ['country', 'Country'], ['address', 'Address', 'full']]

// Body of the New customer pop-up (shared Modal: Esc / backdrop / ✕ ask before throwing away what was typed).
function NewCustomer({ onAdded }) {
  const close = useModalClose()
  const [nc, setNc] = useState({})
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  async function save() {
    if (!String(nc.name || '').trim()) return setErr('Enter the customer name.')
    setBusy(true)
    const fd = new FormData()
    for (const [k, v] of Object.entries(nc)) fd.set(k, v)
    const res = await quickAddCustomer(fd).catch(() => ({ error: "Couldn't save. Check your connection and try again." }))
    setBusy(false)
    if (res?.error) return setErr(res.error)
    onAdded(res.customer)
    close()
  }
  return (
    <>
      <div className="modal-body" onKeyDown={(e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); save() } }}>
        {err && <div className="banner error mb-12" role="alert"><i className="ph ph-warning-circle" /><span>{err}</span></div>}
        <div className="fgrid-2">
          {/* autofocus as an attribute: the Modal opens after this mounts, and showModal() focuses the field that has it */}
          {NEW_CUST.map(([k, label, span]) => (
            <div className={`fg${span ? ` ${span}` : ''}`} key={k}>
              <label htmlFor={`nc-${k}`}>{label}{k === 'name' && <span className="req"> *</span>}</label>
              <input id={`nc-${k}`} value={nc[k] || ''} inputMode={k === 'mobile' ? 'tel' : k === 'email' ? 'email' : undefined}
                ref={k === 'name' ? (el) => el?.setAttribute('autofocus', '') : undefined} onChange={(e) => { setNc((x) => ({ ...x, [k]: e.target.value })); setErr('') }} />
            </div>
          ))}
        </div>
        <p className="muted text-xs mt-10">A customer code is given automatically. Credit limit and other details can be added later under Settings → Customers.</p>
      </div>
      <div className="modal-foot">
        <button type="button" className="btn btn-ghost" onClick={close} disabled={busy}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>
          {busy ? <span className="spin" /> : <i className="ph ph-check" />}{busy ? 'Saving…' : 'Add customer'}
        </button>
      </div>
    </>
  )
}

export default function QuoteForm({ customers: listed, options, fgs = [], salespersons, me, initial, edit, exposure = {}, vatRate }) {
  const [state, action, pending] = useActionState(edit ? updateOrder : createQuote, null)
  // Customers added from this form join the list at once (the cached list catches up on the next load).
  const [added, setAdded] = useState([])
  const customers = added.length ? [...added, ...listed.filter((x) => !added.some((a) => a.id === x.id))] : listed
  const [customerId, setCustomerId] = useState(initial?.customer_id || '')
  const [spId, setSpId] = useState(initial?.salesperson_id || String(me.id))
  // Start with only 1 blank row by default, or existing lines if copying an earlier quote (shown field by field).
  // With no FG list (migrate-017 not run) every line is built field by field, as before.
  const [lines, setLines] = useState(() => (initial?.lines?.length ? initial.lines.map((l) => ({ ...l, custom: true })) : [{ ...blank(), custom: !fgs.length }]))
  const fgOptions = useMemo(() => fgs.map((f) => ({ value: String(f.id), label: fgName(f), badge: f.b_grade ? 'B-grade' : undefined })), [fgs])
  const anyCustom = lines.some((l) => l.custom)
  const [transport, setTransport] = useState(initial?.transport || '0')
  // Currency and VAT exemption are chosen on a new quote only; an admin edit keeps the order's own.
  const [cur, setCur] = useState('SAR')
  const [fx, setFx] = useState('1')
  const [exempt, setExempt] = useState(false)
  const pickCur = (v) => { setCur(v); setFx(v === 'SAR' ? '1' : FX_FIXED[v] || '') }
  const confirmRef = useRef(null)
  const formData = useRef(null)
  const errRef = useRef(null)
  // A server error shows at the top of the form: bring it into view and give it focus.
  useEffect(() => {
    if (!state?.error) return
    errRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    errRef.current?.focus({ preventScroll: true })
  }, [state])

  const c = customers.find((x) => String(x.id) === customerId)
  const colors = options.color || {}
  const calc = lines.map((l) => {
    const m2 = calcM2(+l.width, +l.length, +l.qty)
    const color_name = colors[l.color_code] || l.color_name || ''
    return { color_name, description: l.brand ? describe({ ...l, color_name }) : '', m2, total: lineTotal(m2, +l.qty, +l.price) }
  })
  const rate = edit ? edit.vat_rate : exempt ? 0 : vatRate
  const cc = edit ? edit.currency || 'SAR' : cur
  const t = totals(calc, +transport || 0, rate)
  const filled = lines.filter((l) => l.brand && +l.qty > 0).length
  // Credit limit: open orders of this customer plus this quote.
  const limit = c?.credit_limit != null ? Number(c.credit_limit) : null
  const used = (exposure[c?.id] || 0) + t.total * (cc === 'SAR' ? 1 : Number(fx) || 0)
  const overLimit = limit != null && used > limit
  const pickCustomer = (val) => {
    setCustomerId(val)
    const sp = customers.find((x) => String(x.id) === val)?.salesperson_id
    if (sp && salespersons?.some((s) => s.id === sp)) setSpId(sp)
  }
  const set = (i, k, v) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)))
  const pick = (i, k) => (
    <input name={k} list={`opt-${k}`} value={lines[i][k]} inputMode={INPUT_MODE[k]} onChange={(e) => set(i, k, e.target.value)} aria-label={`${k.replace('_', ' ')} line ${i + 1}`} />
  )

  // Picking an FG fills every attribute of the line from it.
  const pickFg = (i, id) => {
    const f = fgs.find((x) => String(x.id) === id)
    setLines((ls) => ls.map((l, j) => (j !== i ? l : f
      ? { ...l, fg: id, ...Object.fromEntries(PICKS.map((k) => [k, str(f[k])])), b_grade: !!f.b_grade }
      : { ...l, fg: '', ...Object.fromEntries(PICKS.map((k) => [k, ''])), b_grade: false })))
  }
  // Customise keeps what the FG filled in, to change; back to the list clears it.
  const setCustom = (i, on) => {
    if (on) set(i, 'custom', true)
    else setLines((ls) => ls.map((l, j) => (j === i ? { ...l, custom: false, fg: '', ...Object.fromEntries(PICKS.map((k) => [k, ''])), b_grade: false } : l)))
  }

  const addRows = (count = 1) => {
    const n = Math.max(1, Math.min(Number(count) || 1, 50))
    setLines((ls) => [...ls, ...Array.from({ length: n }, () => ({ ...blank(), custom: !fgs.length }))])
  }

  // Browser validation passes first, then the FMS-style confirm dialog; a plain <form action>
  // would also reset the typed lines after a server-side error.
  function submit(e) {
    e.preventDefault()
    formData.current = new FormData(e.currentTarget)
    confirmRef.current.showModal()
  }
  function confirm() {
    confirmRef.current.close()
    startTransition(() => action(formData.current))
  }

  return (
    <form onSubmit={submit}>
      <UnsavedGuard />
      {state?.error && <div ref={errRef} tabIndex={-1} role="alert" className="banner error shake"><i className="ph ph-warning-circle" /><span><b>Not submitted.</b> {state.error}</span></div>}
      {edit && <input type="hidden" name="order_id" value={edit.id} />}
      {edit && (
        <div className="banner warn"><i className="ph ph-pencil-simple" />
          <span>Editing <b>{edit.quote_no}</b> as admin. The status, DOs and PIs stay as they are; lines already dispatched can't go below the dispatched quantity or be removed. Every change is recorded in the order's timeline.</span>
        </div>
      )}
      {initial && !edit && <div className="banner info"><i className="ph ph-copy" /><span>Copied from an earlier quotation — check the lines and prices, then submit.</span></div>}

      <section className="fsec compact">
        <h2 className="fsec-ttl"><i className="ph ph-identification-card" />Customer &amp; Order Information</h2>
        <div className="cust-order-row">
          <div className="fg">
            <label htmlFor="customer">Customer Name <span className="req">*</span></label>
            <div className="fg-pick">
            <Combobox
              id="customer"
              name="customer_id"
              value={customerId}
              onChange={pickCustomer}
              placeholder="Search or select customer…"
              required
              requiredMsg="Choose a customer."
              wide
              options={customers.map((x) => ({
                value: String(x.id),
                label: x.name,
                badge: x.code,
                sub: [x.city, x.mobile, x.address].filter(Boolean).join(' · '),
              }))}
            />
            {!edit && (
              // Inside the quote's form, so its fields have no name (they are never sent with the quote).
              <Modal title="New customer" icon="ph-user-plus" label="New customer" btnIcon="ph-user-plus" btnClass="btn btn-ghost btn-sm"
                ariaLabel="New customer: add one who is not in the list">
                <NewCustomer onAdded={(cust) => { setAdded((a) => [cust, ...a]); pickCustomer(String(cust.id)) }} />
              </Modal>
            )}
            </div>
          </div>
          <div className="fg">
            <label htmlFor="salesperson">Salesperson <span className="req">*</span></label>
            {salespersons ? (
              <Combobox
                id="salesperson"
                name="salesperson_id"
                value={spId}
                onChange={(val) => setSpId(val)}
                placeholder="Select salesperson…"
                required
                requiredMsg="Choose a salesperson."
                options={salespersons.map((s) => ({
                  value: String(s.id),
                  label: s.full_name,
                }))}
              />
            ) : <div className="ro">{me.full_name}</div>}
          </div>
          <Ro label="Quote date" value={day(edit?.quote_date || today())} />
          <Ro label="Validity" value="15 Days" />
          {!edit && (
            <div className="fg">
              <label htmlFor="currency">Currency</label>
              <Combobox id="currency" name="currency" value={cur} onChange={pickCur} required
                options={CURRENCIES.map(([code, n]) => ({ value: code, label: code, sub: n }))} />
            </div>
          )}
          {!edit && cur !== 'SAR' && (
            <div className="fg">
              <label htmlFor="fx">1 {cur} in SAR</label>
              <input id="fx" name="fx" type="number" inputMode="decimal" step="any" min={0.000001} required value={fx} onChange={(e) => setFx(e.target.value)} placeholder="Rate" />
            </div>
          )}
          {!edit && (
            <label className="chk" style={{ alignSelf: 'end', minHeight: 44, display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="checkbox" name="vat_exempt" checked={exempt} onChange={(e) => setExempt(e.target.checked)} />VAT exempt (0%)
            </label>
          )}
        </div>

        {c ? (
          <div className="cust-meta-strip">
            <div className="cust-meta-item">
              <span className="lbl">Code:</span>
              <span className="val badge b-blue">{c.code || '—'}</span>
            </div>
            {c.type && (
              <div className="cust-meta-item">
                <span className="lbl">Type:</span>
                <span className="val badge b-none">{c.type}</span>
              </div>
            )}
            {c.vat_no && (
              <div className="cust-meta-item">
                <span className="lbl">VAT No:</span>
                <span className="val">{c.vat_no}</span>
              </div>
            )}
            {c.cr_no && (
              <div className="cust-meta-item">
                <span className="lbl">CR No:</span>
                <span className="val">{c.cr_no}</span>
              </div>
            )}
            {(c.mobile || c.email) && (
              <div className="cust-meta-item">
                <span className="lbl">Contact:</span>
                <span className="val">{[c.mobile, c.email].filter(Boolean).join(' · ')}</span>
              </div>
            )}
            {(c.address || c.country) && (
              <div className="cust-meta-item cust-meta-addr">
                <span className="lbl">Address:</span>
                <span className="val">{c.country && !String(c.address || '').toLowerCase().includes(String(c.country).toLowerCase()) ? [c.address, c.country].filter(Boolean).join(', ') : c.address || c.country}</span>
              </div>
            )}
            {limit != null && (
              <div className="cust-meta-item cust-meta-addr">
                <span className="lbl">Credit:</span>
                <span className={`val${overLimit ? ' red fw6' : ''}`}>
                  SAR {money(used)} with this quote, of a SAR {money(limit)} limit
                  {(exposure[c.id] || 0) > 0 && <span className="muted"> (SAR {money(exposure[c.id])} in open orders)</span>}
                </span>
              </div>
            )}
          </div>
        ) : (
          <div className="cust-meta-hint">
            <i className="ph ph-info" /> Select a customer to view code, tax registration, and contact details
          </div>
        )}
      </section>

      <div className="card">
        <div className="tbl-top">
          <h2 className="tbl-ttl">
            <i className="ph ph-package" />
            Line items <span className="badge b-none">{plural(lines.length, 'line')} · {filled} filled</span>
          </h2>
        </div>
        <div className="tbl-wrap">
          <table className="tbl lines">
            <thead>
              <tr>
                <th>#</th>
                {anyCustom ? (
                  <><th>Brand</th><th>Color code</th><th>Grade</th><th>Core</th><th>Al skin</th>
                    <th>Width</th><th>Length</th><th>Thickness</th><th title="Sold from B-grade stock">B-grade</th></>
                ) : <th colSpan={9}>Finished good</th>}
                <th>Qty (PCS)</th><th>Unit price</th><th className="r">Total M2</th><th className="r">Total ({cc})</th><th><span className="sr-only">Remove</span></th>
              </tr>
            </thead>
            {lines.length === 0 ? (
              <tbody>
                <tr>
                  <td colSpan={15} className="lines-empty">No line items yet. Use <b>Add line</b> below to start.</td>
                </tr>
              </tbody>
            ) : (
              lines.map((l, i) => (
                <tbody key={i} className="qline">
                  <tr>
                    <td className="c-no muted"><span className="line-no"><span className="line-word">Line </span>{i + 1}</span><input type="hidden" name="line_id" value={l.id || ''} /></td>
                    {l.custom ? (
                      <>
                        <td className="c-brand" data-label="Brand">{pick(i, 'brand')}</td>
                        <td className="c-color_code" data-label="Color code">{pick(i, 'color_code')}</td>
                        {PICKS.slice(2).map((k) => <td key={k} className={`c-${k}`} data-label={LABELS[k]}>{pick(i, k)}</td>)}
                        <td className="c-bgrade" data-label="B-grade">
                          <input type="hidden" name="b_grade" value={l.b_grade ? '1' : ''} />
                          <input type="checkbox" checked={!!l.b_grade} onChange={(e) => set(i, 'b_grade', e.target.checked)} aria-label={`B-grade line ${i + 1}`}
                            title="Sold from B-grade stock (QC B-grade pieces)" style={{ width: 18, height: 18 }} />
                        </td>
                      </>
                    ) : (
                      <td className="c-fg" colSpan={9} data-label="Finished good">
                        {PICKS.map((k) => <input key={k} type="hidden" name={k} value={l[k]} />)}
                        <input type="hidden" name="b_grade" value={l.b_grade ? '1' : ''} />
                        <div className="fg-pick">
                          <Combobox value={l.fg} onChange={(v) => pickFg(i, v || '')} placeholder="Search finished good by code or colour…" wide
                            options={l.bOnly ? fgOptions.filter((o) => o.badge) : fgOptions} />
                          <label className="fg-bonly" title="Show only B-grade finished goods">
                            <input type="checkbox" checked={!!l.bOnly} aria-label={`Only B-grade, line ${i + 1}`}
                              onChange={(e) => { const on = e.target.checked; set(i, 'bOnly', on); if (on && l.fg && !l.b_grade) pickFg(i, '') }} />
                            B-grade
                          </label>
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCustom(i, true)}>
                            <i className="ph ph-sliders-horizontal" />{l.fg ? 'Change details' : 'Customise'}
                          </button>
                        </div>
                      </td>
                    )}
                    <td className="c-qty" data-label="Qty (PCS)"><input name="qty" type="number" inputMode="numeric" min={l.min || 0} step="1" value={l.qty} title={l.min ? `${l.min} PCS already dispatched` : undefined} onChange={(e) => set(i, 'qty', e.target.value)} aria-label={`qty line ${i + 1}`} /></td>
                    <td className="c-price" data-label="Unit price"><input name="price" type="number" inputMode="decimal" min="0" step="0.01" value={l.price} onChange={(e) => set(i, 'price', e.target.value)} aria-label={`price line ${i + 1}`} /></td>
                    <td className="num c-m2" data-label="Total M2">{calc[i]?.m2 ? money(calc[i].m2) : <span className="muted">—</span>}</td>
                    <td className="num fw6 c-total" data-label={`Total (${cc})`}>{calc[i]?.total ? money(calc[i].total) : <span className="muted">—</span>}</td>
                    <td className="c-del">
                      {l.locked ? (
                        <span className="line-lock" role="img" aria-label={`Line ${i + 1} is on a Delivery Order and can't be removed`} title="On a Delivery Order, so it can't be removed"><i className="ph ph-lock-simple" /></span>
                      ) : (
                        <button type="button" className="btn-link danger" aria-label={`Remove line ${i + 1}`} title="Remove line"
                          onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>
                          <i className="ph ph-trash" />
                        </button>
                      )}
                    </td>
                  </tr>
                  <tr className="qline-desc">
                    <td colSpan={15}>
                      {calc[i]?.description
                        ? <><span className="doc-ref">{calc[i].description}</span>{!calc[i].description.includes(calc[i].color_name) && calc[i].color_name && <> · {calc[i].color_name}</>} · priced per {calc[i].m2 ? 'M2' : 'piece'}</>
                        : <span className="muted">{l.custom ? 'Pick a brand to build the material description.' : 'Pick a finished good from the list, or press Customise if it isn’t there.'}</span>}
                      {fgs.length > 0 && l.custom && (
                        <button type="button" className="btn-link text-xs ml-8" onClick={() => setCustom(i, false)}><i className="ph ph-list-magnifying-glass" />Pick from FG list</button>
                      )}
                    </td>
                  </tr>
                </tbody>
              ))
            )}
          </table>
        </div>
        <div className="tbl-actions-bar">
          <div className="tbl-actions-left">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => addRows(1)}>
              <i className="ph ph-plus" /> Add line
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => addRows(5)}>
              <i className="ph ph-plus-circle" /> Add 5 lines
            </button>
          </div>
        </div>
        {PICKS.map((k) => (
          <datalist key={k} id={`opt-${k}`}>
            {k === 'color_code'
              ? Object.entries(colors).map(([code, name]) => <option key={code} value={code}>{name}</option>)
              : (options[k] || []).map((v) => <option key={v} value={v} />)}
          </datalist>
        ))}
        <div className="tbl-foot">
          <div className="fg" style={{ flex: 1, minWidth: 260 }}>
            <label htmlFor="notes">Notes / Remarks</label>
            <textarea id="notes" name="notes" rows={4} defaultValue={initial?.notes} />
          </div>
          <div className="sum">
            <div>Subtotal ({cc}) <b>{money(t.subtotal)}</b></div>
            <div><label htmlFor="transport" className="sub" style={{ fontWeight: 400 }}>Transport ({cc})</label>
              <input id="transport" name="transport" type="number" inputMode="decimal" min="0" step="0.01" value={transport} onChange={(e) => setTransport(e.target.value)} />
            </div>
            <div>{Number(rate) ? `VAT ${vatPct(rate)} (${cc})` : 'VAT exempt'} <b>{money(t.vat)}</b></div>
            <div className="grand">Total ({cc}) <b>{money(t.total)}</b></div>
          </div>
        </div>
      </div>

      <div className="form-bar">
        <span className="form-bar-total">{Number(rate) ? 'Total incl. VAT' : 'Total, VAT exempt'} <b>{cc} {money(t.total)}</b></span>
        <Link prefetch={false} className="btn btn-ghost" href={edit ? `/orders?view=${edit.id}` : '/orders'}>Cancel</Link>
        <button className="btn btn-primary" disabled={pending}>
          {pending ? <span className="spin" /> : <i className={`ph ${edit ? 'ph-check' : 'ph-seal-check'}`} />}
          {pending ? 'Saving…' : edit ? 'Save changes' : 'Submit for approval'}
        </button>
      </div>

      <dialog ref={confirmRef} className="modal small" aria-label={edit ? 'Save order changes' : 'Submit quotation'}
        onMouseDown={(e) => { if (e.target === confirmRef.current) confirmRef.current.close() }}>
        <div className="modal-header">
          <div className="modal-ttl"><i className={`ph ${edit ? 'ph-pencil-simple' : 'ph-seal-check'}`} />{edit ? `Save changes to ${edit.quote_no}?` : 'Submit for approval?'}
            <button type="button" className="btn-link x" onClick={() => confirmRef.current.close()} aria-label="Close" tabIndex={-1}><i className="ph ph-x" /></button>
          </div>
        </div>
        <div className="modal-body">
          <p><b><bdi>{c?.name || 'Customer'}</bdi></b> · {filled} line{filled === 1 ? '' : 's'} · <b>{cc} {money(t.total)}</b> {Number(rate) ? 'incl. VAT' : 'VAT exempt'}.</p>
          {overLimit && <div className="banner warn"><i className="ph ph-warning" /><span>Over the credit limit: SAR {money(used)} of SAR {money(limit)}.</span></div>}
          <p>{edit
            ? 'Documents already issued keep their numbers; printing them again shows the corrected details.'
            : "An approver will see it under To approve. You can't edit it after submitting."}</p>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn btn-ghost" onClick={() => confirmRef.current.close()}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={confirm}><i className={`ph ${edit ? 'ph-check' : 'ph-paper-plane-tilt'}`} />{edit ? 'Save' : 'Submit'}</button>
        </div>
      </dialog>
    </form>
  )
}
