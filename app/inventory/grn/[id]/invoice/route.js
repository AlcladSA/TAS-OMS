import { db, requireRole } from '@/lib/server'
import { openInvoice } from '@/lib/drive'

// The vendor invoice file attached to a GRN, streamed from Google Drive to signed-in store users only.
export async function GET(_req, { params }) {
  await requireRole('manager')
  const { data } = await db().from('grns').select('invoice_path').eq('id', (await params).id).maybeSingle()
  if (!data?.invoice_path) return new Response('No invoice file attached to this GRN.', { status: 404 })
  try {
    return await openInvoice(data.invoice_path)
  } catch (e) {
    console.error('GRN invoice open:', e.message)
    return new Response('Could not open the invoice file. Try again in a moment.', { status: 500 })
  }
}
