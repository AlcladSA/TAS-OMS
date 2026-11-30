import { redirect } from 'next/navigation'

// Old /production/plan/ID links open the production order's page.
export default async function PlanPage({ params, searchParams }) {
  const sp = await searchParams
  const extra = new URLSearchParams(Object.entries(sp).filter(([k]) => ['ok', 'error'].includes(k)))
  redirect(`/production/order/${(await params).id}${extra.size ? `?${extra}` : ''}`)
}
