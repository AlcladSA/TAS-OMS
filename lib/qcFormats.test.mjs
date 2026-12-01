// npm test   (the paper QC formats: every row fills columns A-E, results point at a check code of that format)
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { FM09_COLS, FM09_FINAL, QC_SHEETS } from './qcFormats.js'

const PREFIX = { LD_A: 'LDA-', LD_B: 'LDB-', FR_B1: 'FB1-', FR_A2: 'FA2-', TOP_COIL: 'TC-', BOTTOM_COIL: 'BC-', ADHESIVE: 'AD-', PROTECTIVE: 'PF-' }

test('incoming formats: each row covers the five spec columns', () => {
  for (const [form, sheet] of Object.entries(QC_SHEETS)) {
    let carry = [0, 0, 0, 0, 0] // rows still covered from above, per column A-E
    sheet.rows.forEach((row, r) => {
      let col = 0
      const next = carry.map((n) => Math.max(0, n - 1))
      for (const cell of row.filter((c) => c.text != null)) {
        while (carry[col] > 0) col++
        for (let k = 0; k < cell.cs; k++) next[col + k] = cell.rs - 1
        col += cell.cs
      }
      while (col < 5 && carry[col] > 0) col++
      assert.equal(col, 5, `${form} row ${r + 1}`)
      carry = next
      for (const c of row) if (c.res) assert.ok(c.res.startsWith(PREFIX[form]), `${form} row ${r + 1}: ${c.res}`)
    })
  }
})

test('FM/09: 17 columns in the grid and the final band', () => {
  assert.equal(FM09_COLS.length, 17)
  assert.equal(FM09_FINAL.reduce((n, [, , cs]) => n + cs, 0), 17)
})
