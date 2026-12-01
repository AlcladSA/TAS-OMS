'use client'
import { useState } from 'react'
import { today } from '@/lib/tas'
import { Combobox } from '../../../ui'
import LinesForm from '../../LinesForm'

// New issue: the header, plus the lines with their batches (migrate-033). The From store is kept here so each
// line can show that store's batches, oldest first. stock = batch_stock rows with something left.
export default function IssueForm({ action, materials, stores, plan, fromDefault, stock }) {
  const [from, setFrom] = useState(fromDefault)
  const opt = (s) => ({ value: String(s.id), label: s.label, badge: s.type })
  return (
    <LinesForm action={action} materials={materials} submit={{ label: 'Save issue', icon: 'ph-check' }} batchPick={{ store: from, stock }}>
      <h2 className="fsec-ttl"><i className="ph ph-arrows-left-right" />Issue material{plan && ` for ${plan.plan_no}`}</h2>
      {plan && <input type="hidden" name="plan" value={plan.id} />}
      <div className="fgrid-2">
        <div className="fg">
          <label htmlFor="from">From store <span className="req">*</span></label>
          <Combobox id="from" name="from" value={from} onChange={(v) => setFrom(v || '')} placeholder="Select store…" required
            requiredMsg="Choose a source store." wide options={stores.map(opt)} />
        </div>
        <div className="fg">
          <label htmlFor="to">To line / store <span className="req">*</span></label>
          <Combobox id="to" name="to" defaultValue={plan?.line_store_id ? String(plan.line_store_id) : ''} placeholder="Select production line or store…"
            required requiredMsg="Choose a destination line or store." wide
            options={[...stores.filter((s) => s.type === 'WIP'), ...stores.filter((s) => s.type !== 'WIP')].map(opt)} />
        </div>
        <div className="fg"><label htmlFor="date">Issue date</label><input id="date" name="date" type="date" defaultValue={today()} max={today()} required /></div>
        <div className="fg"><label htmlFor="requested_by">Requested by</label><input id="requested_by" name="requested_by" placeholder="Shift incharge / operator" /></div>
        <div className="fg full"><label htmlFor="notes">Notes</label><input id="notes" name="notes" /></div>
      </div>
    </LinesForm>
  )
}
