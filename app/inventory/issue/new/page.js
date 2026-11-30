import { db, fetchAll, requireRole } from '@/lib/server'
import { invMasters, storeLabel } from '@/lib/inventory'
import { createTransfer } from '../../actions'
import { IntentLink, LinkBusy } from '../../../ui'
import InvTabs from '../../InvTabs'
import IssueForm from './IssueForm'

export const metadata = { title: 'New Issue' }

// ?plan=<id>: RM for a production plan — goes to the plan's line, from that plant's RM store, and is linked to the plan.
// Each line shows the From store's batches it takes, oldest first, and the store can change them (migrate-033).
export default async function NewIssue({ searchParams }) {
  const sp = await searchParams
  const planId = sp.plan
  const backHref = sp.back === '/inventory' ? '/inventory' : '/inventory/issue'
  const backLabel = sp.back === '/inventory' ? 'Back to Raw material' : 'Back to Outwards'
  const [, { missing, stores, materials }, plan, stock] = await Promise.all([
    requireRole('manager'),
    invMasters(),
    /^\d+$/.test(planId || '') ? db().from('production_plans').select('id, plan_no, line_store_id, line:stores(plant_code)').eq('id', planId).maybeSingle().then((r) => r.data) : null,
    fetchAll(() => db().from('batch_stock').select('store_id, material_id, batch_no, qty, first_id').gt('qty', 0).order('first_id').order('batch_no')).catch(() => []),
  ])
  const rm = plan && stores.filter((s) => s.plant_code === plan.line.plant_code && s.type === 'RM')
  return (
    <>
      <InvTabs tab="issue" missing={missing} />
      <div className="mb-12">
        <IntentLink href={backHref} className="btn btn-ghost btn-sm">
          <LinkBusy /><i className="ph ph-arrow-left" />{backLabel}
        </IntentLink>
      </div>
      <IssueForm action={createTransfer} materials={materials} plan={plan} stock={stock}
        fromDefault={rm?.length === 1 ? String(rm[0].id) : ''}
        stores={stores.map((s) => ({ id: s.id, type: s.type, label: storeLabel(s) }))} />
    </>
  )
}
