// PO currency and tax (migrate-029). A PO's rates are in its currency; fx_rate = SAR for 1 unit of it.
export const CURRENCIES = [
  ['SAR', 'Saudi riyal'], ['USD', 'US dollar'], ['EUR', 'Euro'], ['CNY', 'Chinese yuan'], ['AED', 'UAE dirham'],
  ['GBP', 'British pound'], ['INR', 'Indian rupee'], ['TRY', 'Turkish lira'], ['KRW', 'Korean won'], ['JPY', 'Japanese yen'],
]
// Pegged to the riyal, so the rate can be filled in; the rest change daily and are typed per PO.
export const FX_FIXED = { USD: '3.75', AED: '1.0211' }
export const TAX_PRESETS = [0, 5, 15]

// Subtotal, tax and total of a PO (or form lines) in its currency, and the total in SAR.
export function poTotals({ items = [], currency, fx_rate }) {
  const cur = currency || 'SAR'
  const fx = cur === 'SAR' ? 1 : Number(fx_rate) || 0
  let sub = 0, tax = 0
  for (const i of items) {
    const amount = (Number(i.qty) || 0) * (Number(i.rate) || 0)
    sub += amount
    tax += (amount * (Number(i.tax_pct) || 0)) / 100
  }
  return { cur, fx, sub, tax, total: sub + tax, sar: (sub + tax) * fx }
}
