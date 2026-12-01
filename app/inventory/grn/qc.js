// GRN QC checks (migrate-030 / 031): the allowed range of a check for one material, whether a value is out of it,
// and the spec text the inspection formats print. A NUMBER check's range is min..max, or the material's own
// thickness / width × ref_factor ± tol (or ± tol_pct %); a CHOICE is out of spec when ok_options is set and the pick
// isn't in it; PASS_FAIL fails on 'FAIL'.

const list = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean)
// QC ends with a decision. Pass: accepted quantity goes into stock (any rejected quantity typed on a line is still
// rejected). Reject: everything received is rejected and the PO goes On hold (qcGRN in app/inventory/actions.js).
export const QC_DECISION = [
  { label: 'Reject', icon: 'ph-x-circle', cls: 'btn btn-danger', name: 'decision', value: 'REJECT' },
  { label: 'Pass', icon: 'ph-seal-check', cls: 'btn btn-success', name: 'decision', value: 'PASS' },
]
export const optionsOf = (c) => list(c.options)
const round = (n) => +n.toFixed(4)

export function nominalOf(c, m) {
  if (!c.ref) return null
  const base = Number(m?.[c.ref])
  return base ? round(base * (Number(c.ref_factor) || 1)) : null
}

export function rangeOf(c, m) {
  if (c.check_type !== 'NUMBER') return null
  if (c.ref) {
    const nom = nominalOf(c, m)
    if (nom == null) return null
    const t = c.tol != null ? Number(c.tol) : c.tol_pct != null ? (nom * Number(c.tol_pct)) / 100 : null
    return t == null ? null : [round(nom - t), round(nom + t)]
  }
  const lo = c.min_value == null ? null : Number(c.min_value)
  const hi = c.max_value == null ? null : Number(c.max_value)
  return lo == null && hi == null ? null : [lo, hi]
}

// Min / max as the format prints them: the range for this material, else the format's own wording.
export function minMaxOf(c, m) {
  const r = rangeOf(c, m)
  if (r) return [r[0] ?? '', r[1] ?? '']
  const nom = nominalOf(c, m)
  return nom != null ? [`${nom}`, ''] : ['', '']
}

export function specText(c, m) {
  const r = rangeOf(c, m)
  const nom = nominalOf(c, m)
  const range = r ? (r[0] != null && r[1] != null ? `${r[0]}–${r[1]}` : r[0] != null ? `≥ ${r[0]}` : `≤ ${r[1]}`) : nom != null ? `Nominal ${nom}` : ''
  if (c.check_type === 'CHOICE' && !c.spec && list(c.ok_options).length) return list(c.ok_options).join(' / ')
  return [range, !r || c.ref ? c.spec : ''].filter(Boolean).join(' · ') || c.spec || ''
}

export function isBad(c, m, v) {
  if (v == null || v === '') return false
  if (c.check_type === 'PASS_FAIL') return v === 'FAIL'
  if (c.check_type === 'CHOICE') return list(c.ok_options).length > 0 && !list(c.ok_options).includes(v)
  if (c.check_type !== 'NUMBER') return false
  const r = rangeOf(c, m)
  if (!r) return false
  const n = Number(v)
  return (r[0] != null && n < r[0]) || (r[1] != null && n > r[1])
}

// A result as the report shows it: "0.30 mm", "OK" / "Not OK", the pick, or the note.
export function shown(c, v) {
  if (v == null || v === '') return ''
  if (c.check_type === 'PASS_FAIL') return v === 'FAIL' ? 'Not OK' : 'OK'
  return c.check_type === 'NUMBER' && c.unit ? `${v} ${c.unit}` : String(v)
}

// One line of results for the GRN slip: "Thickness 0.30 mm · Appearance OK".
export function resultText(checks, results = {}) {
  return checks.filter((c) => results[c.code] != null && results[c.code] !== '').map((c) => `${c.name} ${shown(c, results[c.code])}`).join(' · ')
}
