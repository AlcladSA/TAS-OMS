'use client'
import { useRef, useState } from 'react'

// Keys are counted, not random, so the server and browser render the same field ids.
const blank = (key) => ({ key, bank: '', swift: '', currency: 'SAR', acc: '', iban: '' })
const FIELDS = [['bank', 'Bank name', 'e.g. Bank name'], ['swift', 'SWIFT code', 'e.g. ABCDSARI'], ['currency', 'Currency', 'e.g. SAR'], ['acc', 'Account no', 'e.g. 0000 0000 0000'], ['iban', 'IBAN', 'e.g. SA00 0000 0000 0000 0000 0000']]

// Settings → Bank Accounts: any number of accounts, printed on quotes and proforma invoices in this order.
// Sent to saveSettings as one JSON field (bank_accounts); rows with no account no and no IBAN are dropped there.
export default function BankAccounts({ initial }) {
  const [rows, setRows] = useState(() => (initial.length ? initial : [{}]).map((b, i) => ({ ...blank(`b${i}`), ...b })))
  const next = useRef(rows.length)
  const set = (key, k, v) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, [k]: v } : r)))
  const json = JSON.stringify(rows.map(({ key, ...b }) => b))

  return (
    <div className="bank-list">
      <input type="hidden" name="bank_accounts" value={json} />
      {rows.map((r, n) => (
        <fieldset key={r.key} className="bank-row">
          <legend className="bank-row-ttl">
            Bank account {n + 1}
            <button type="button" className="btn-link danger" aria-label={`Remove bank account ${n + 1}`} title="Remove"
              onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}><i className="ph ph-trash" /></button>
          </legend>
          {FIELDS.map(([k, label, ph]) => (
            <div className={`fg bank-${k}`} key={k}>
              <label htmlFor={`bank-${r.key}-${k}`}>{label}{k === 'bank' && <span className="req"> *</span>}</label>
              <input id={`bank-${r.key}-${k}`} value={r[k]} placeholder={ph} maxLength={k === 'currency' ? 3 : 80} required={k === 'bank' && !!(r.acc || r.iban)}
                style={k === 'currency' || k === 'swift' || k === 'iban' ? { textTransform: 'uppercase' } : undefined}
                onChange={(e) => set(r.key, k, e.target.value)} />
            </div>
          ))}
        </fieldset>
      ))}
      {rows.length === 0 && <p className="muted text-sm">No bank accounts: quotes and proforma invoices will print without bank details.</p>}
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setRows((rs) => [...rs, blank(`b${next.current++}`)])}>
        <i className="ph ph-plus" />Add bank account
      </button>
    </div>
  )
}
