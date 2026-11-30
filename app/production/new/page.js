import { redirect } from 'next/navigation'

// Old "New plan" links: production orders are created from Production (Create production order on a product).
export default function NewPlanPage() {
  redirect('/production')
}
