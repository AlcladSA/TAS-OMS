import { requireRole } from '@/lib/server'
import { prodMissing, prodTabCounts } from '@/lib/production'
import ProdTabs from '../../ProdTabs'
import EntryForm from '../EntryForm'

export const metadata = { title: 'Enter Production' }

// A production entry on its own page: Production entries' "Without an order", or ?plan=<id> for an order.
export default async function NewDpr({ searchParams }) {
  const planId = (await searchParams).plan
  const [, missing, counts] = await Promise.all([requireRole('plant'), prodMissing(), prodTabCounts()])
  return (
    <>
      <ProdTabs tab="dpr" missing={missing} counts={counts} />
      <EntryForm planId={planId} />
    </>
  )
}
