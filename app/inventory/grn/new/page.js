import { redirect } from 'next/navigation'

export const metadata = { title: 'New GRN' }

export default async function NewGRNPage({ searchParams }) {
  const sp = await searchParams
  redirect(`/inventory/po?receive=${sp.po || '1'}`)
}
