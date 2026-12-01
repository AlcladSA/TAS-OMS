# UI fix plan for the 1 Dec 2026 audit

**Read first:** `UI-AUDIT-2026-12-01.html` in this folder, also published at https://claude.ai/artifact/VHzP3DEEpJzBFLqdz96pnK. It lists 21 findings: 3 P1, 11 P2 and 7 P3. This plan turns them into edits. Every location below was confirmed on 1 Dec at commit `333d410`, but check each line before you edit it.

## Ground rules for this repo

- The stack is Next.js 16 (App Router, plain JS) with Supabase. There is no Tailwind. All styling is in `app/globals.css`, and the shared UI is in `app/ui.js`.
- Reuse what already exists rather than writing new versions:
  - from `ui.js`: `Modal`, `ConfirmButton`, `askConfirm`, `RouteDialog`;
  - the toast in `Shell.js`, which is triggered through the existing `setToast` / toast helper;
  - the colour tokens in `:root` and `:root[data-theme="dark"]`.
- Don't load data for client UI through Server Actions. Use a GET route handler instead (see `app/orders/[id]/detail`).
- Don't add `app/loading.js` back.
- Never commit `scripts/check_columns.py`, `scripts/check_existing.py` or `scripts/insert_erp_materials.py`. They contain a service-role key.
- When you're done, add a new numbered section to the end of `productlog.md`, written like the existing ones.
- Don't commit or push until the user says so. Pushing needs a special credential setup, so ask the user first.
- A dev server is already running on http://localhost:3000, started by another session. Use it, and don't restart it.

## Step 1: P1 issues (do these first)

1. **Settings Save fails silently.**
   - The problem: `app/admin/settings/SettingsTabs.js:30-33` hides inactive tab panels with `display:none`. All tabs share one form (`settings/page.js` ~242). When a required field on a hidden tab is invalid, the browser can't focus it, so nothing happens.
   - The fields affected: `vat_pct`, `quote_digits`, `quote_start`, the prefix input with a `pattern` (~line 36), and the bank name, which becomes required once an account no or IBAN is filled in (`BankAccounts.js:29`).
   - Fix: in `SettingsTabs`, add a capturing `invalid` listener on the form. It should find the panel that holds `e.target`, switch `activeTab` to it, and focus the field once it is visible. Each panel needs a `data-tab` (or `id`) so it can be found.
   - Check: on the Company tab, empty a required field. Switch to another tab and press Save. The app should jump back to that tab and show the browser's message.
2. **The `b-danger` class doesn't exist.** Change it to `b-bad` (defined at `globals.css:910`) in all 6 places:
   - `production/reports/page.js:273,469`
   - `production/reports/DailyConsumptionTable.js:392,503`
   - `production/dpr/DprDialog.js:203`
   - `admin/bom/BomDialog.js:258`
3. **One-tap delete of an inspection reading.** In `app/production/dpr/Fm09.js:63-66`, swap the plain submit button inside `<form action={deleteInspection}>` for `ConfirmButton`. Read its props at `ui.js:266`. Use a message like "Remove the {time} reading?" and keep the `aria-label`.

## Step 2: forms and feedback (P2)

4. **"New customer" popup loses typed data** (`app/orders/new/QuoteForm.js:368-393`). Its hand-written `<dialog>` closes on a backdrop click. Replace it with the shared `Modal`, which already asks before discarding a changed form (`data-nodirty`). Keep the current fields and the code that saves the new customer.
5. **Remove `alert()`:**
   - `app/inventory/bom/NewRecipeDialog.js:44`: show a success toast saying "Recipe saved". Remove the "Run supabase/migrate-018.sql…" text entirely.
   - `app/DriveSyncButton.js:24`: show an error toast, or the app's banner, saying "Couldn't sync orders to Google Drive. Try again." Put `err.message` in `console.error` only.
6. **Link labels to their fields.** Use `useId()` with `htmlFor` and `id`, following the pattern in `BankAccounts.js:28-29`:
   - `admin/bom/CalculatorCard.js:54-172` (9 fields)
   - `inventory/bom/NewRecipeDialog.js:61-168` (6 fields)
   - `admin/bom/BomDialog.js:168,292,309` (3 fields)
   - In the PO line rows, the material `Combobox` has no label. Pass an `aria-label` such as `Material, line ${i + 1}`. If Combobox doesn't accept one, add that prop to Combobox in `ui.js`.
7. **Settings tabs, screen-reader roles** (`SettingsTabs.js:9-33`). Choose one of these two:
   - (a) The full tab pattern: `role="tablist"` on the wrapper, `id` plus `aria-controls` on each tab, `aria-labelledby` on each panel, left/right arrow keys, and `tabIndex` -1 on inactive tabs.
   - (b) Remove `role="tab"` and `role="tabpanel"`, and give each button `aria-pressed`.

   Prefer (b) unless (a) turns out to be just as small. Also delete the unused `title` prop (`page.js:63` and the others), which is P3 item 18.
8. **Skipped heading level:** at `admin/settings/page.js:191-194`, change the `h4` to `h3`. Its inline style keeps it looking the same.

## Step 3: touch and type sizes (P2)

9. **Touch sizes.** In the `@media (pointer: coarse)` block (`globals.css` ~1326), add these to the list that gets `min-height: 44px` / `min-width: 44px`:
   - `.qc-tbl .qc-pf .btn` (this is currently overridden by the 28px rule at `:376`, so the touch rule's selector must be at least as specific)
   - `.btn-caret` (24px, defined at `:2451`)
   - `.qc-tbl input`, which needs `min-height: 44px` only
10. **Text below 12px.** Raise the secondary text the audit measured to at least `0.75rem`:
    - the dashboard tile sub-lines ("0 orders", "1 quote")
    - the phone order-card column labels ("Pipeline", "Status")
    - the report subtitles
    - the tab count badges (11.2px)

    Find the rules by searching `globals.css` for `font-size: 0.6875rem`, `0.7rem` and `11px`. Leave alone anything under `.doc` and `.qcs-*`: those are printed paper forms.
11. **Arabic names.** `.cn-ar` (`globals.css:2297`) is `0.92em`. Make it `1em` or larger. Arabic needs at least as much size as the Latin name.

## Step 4: missing class names and colours (P2)

12. **Class names used in JSX but never defined.** Map each one to an existing class or add it once to `globals.css`. Search for each name with `grep -rnw <name> app --include=*.js`:

    | Class | Uses | What to do |
    |---|---|---|
    | `text-center` | 3 (GRNTable, POTable, OrdersView empty rows) | Replace with `tc` (`globals.css:127`) |
    | `btn-secondary` | 2 (`inventory/page.js:147`, `production/fg/page.js:79`) | Replace with `btn-ghost` |
    | `btn-subtle` | 1 | Replace with `btn-ghost` |
    | `btn-icon` | 3 | Replace with `btn-ic`, the existing icon-button class |
    | `tbl-sm` | 8 | Define it: a compact table with smaller cell padding |
    | `stat-sub` | 6 | Define it, matching the other stat sub-lines |
    | `mb-1` | 16 | Define it, or use existing spacing helpers |
    | `text-base` | 2 | Define it, or use existing type helpers |
    | `fw4` | 4 | Define it, or use existing type helpers |
    | `flex-wrap` | 3 | Define it, or use existing layout helpers |
    | `block` | 35 | Check what it was meant to do in CalculatorCard and NewRecipeDialog before you decide |

    Check `globals.css` first for helpers such as `.d-flex` or `.gap-6`, and follow their naming.
13. **Colours typed in directly** (`globals.css:985-1170`, about 70 values in `.order-act-btn.*` and `.print-btn`). Add `--btn-*` tokens to both `:root` and `:root[data-theme="dark"]`, and point these rules at them. Remove `!important` where the selector's own specificity is enough. Leave `.qcs-*` alone: those are deliberate paper-form colours.
14. **Row tints invisible in dark mode.** Change `rgba(239, 68, 68, 0.05)` to `var(--bad-bg)` in two places: `production/dpr/DprDialog.js:180` and `production/reports/page.js` ~430.

## Step 5: performance (P2)

15. **`loadMasterRows`** (`app/admin/actions.js:372`) is called from `app/admin/[master]/MasterFields.js:108` to load paged rows.
    - Move it to a GET route handler, for example `app/admin/[master]/rows/route.js`, that takes `table, offset, limit, term, sort, kind` as query params.
    - Keep the same auth and role check as the action, and only allow tables on its allow-list.
    - Fetch the route from `MasterFields`. Then delete the action, unless something else still uses it.

## Step 6: P3 polish

16. `inventory/grn/GRNDialog.js:312-315`: wrap the preview `.doc` and the QC sheets in `<div className="doc-scroll">`.
17. `globals.css:727` and `:800`: change `calc(100vh - …)` to `calc(100dvh - …)`. Keep the `100vh` line before it as a fallback, the way `.app` at `:148` does.
18. Delete the unused `title` prop from `SettingsTabs`. This is the same change as item 7.
19. `admin/settings/BankAccounts.js:6`: the placeholders look like real account details. Change them to obviously generic examples, such as `e.g. Bank name`, `e.g. SA00 0000 …`.
20. `plant/PlantClient.js:208-213`: replace the inline-styled empty state with the existing `.empty` class. In `admin/settings/page.js`, replace the inline header styles that copy `.tbl-top` / `.tbl-ttl` with those classes. Only change ones that will look identical afterwards.
21. Two findings need no code change. Note them in productlog and leave them: 28px desktop buttons on non-coarse touch PCs, and the caret-only keyboard expand on stock and PO rows.

## How to check when done

Run all of these against http://localhost:3000 (already signed in as admin in the browser pane), in both light and dark mode:

- `npm run build` passes, and the browser console has no errors on the changed pages.
- Settings: the hidden-tab invalid field case from item 1 now jumps to the right tab.
- Production reports, the DPR dialog and the BOM dialog: the over-5% badges are red.
- New quotation → "Customer not in the list?": type something, click outside the popup, and the app asks before discarding.
- At 375 px with touch emulated (pointer: coarse):
  - GRN QC buttons and the row expand caret are at least 44px tall;
  - no page scrolls sideways;
  - no on-screen text outside printed documents is below 12px.
- Repeat the 20-page contrast check from the audit. It should still pass.
- Re-run `/impeccable audit`. The target is 17/20 or better.

Report back:
- which findings were fixed, which were skipped and why;
- the files changed;
- anything you couldn't verify.
