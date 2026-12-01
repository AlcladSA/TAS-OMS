// Every report in the Reports section, in list order. Plain data: the report list (a client component) and the
// server both read it. href without a key = one of the older hand-built pages.
export const REPORT_GROUPS = [
  ['Sales', [
    ['/admin/reports', 'Orders register', 'ph-file-text'],
    ['/admin/reports/salespeople', 'By salesperson', 'ph-user'],
    ['/admin/reports/customers', 'By customer', 'ph-storefront'],
    ['/admin/reports/sales-items', 'By item', 'ph-stack'],
    ['/admin/reports/backlog', 'Order backlog', 'ph-hourglass'],
    ['/admin/reports/lost', 'Lost quotes', 'ph-x-circle'],
  ]],
  ['Money', [
    ['/admin/reports/receivables', 'Receivables ageing', 'ph-receipt'],
    ['/admin/reports/payments', 'Payments received', 'ph-currency-circle-dollar'],
  ]],
  ['Operations', [
    ['/admin/reports/waiting', 'Waiting times', 'ph-clock'],
    ['/admin/reports/dispatch', 'Dispatch register', 'ph-truck'],
  ]],
  ['Buying', [
    ['/admin/reports/purchases', 'Purchase register', 'ph-shopping-cart'],
    ['/admin/reports/vendors', 'By vendor', 'ph-buildings'],
    ['/admin/reports/incoming-qc', 'Incoming QC', 'ph-seal-check'],
  ]],
  ['Stock', [
    ['/admin/reports/stock', 'Stock on hand', 'ph-warehouse'],
    ['/admin/reports/ledger', 'Stock movements', 'ph-arrows-left-right'],
  ]],
  ['Production', [
    ['/production/reports?tab=output', 'Output and yield', 'ph-chart-bar'],
    ['/production/reports?tab=consumption', 'Daily consumption', 'ph-calendar'],
    ['/production/reports?tab=variance', 'Consumption variance', 'ph-scales'],
    ['/production/reports?tab=scrap', 'Wastage and scrap', 'ph-recycle'],
    ['/admin/reports/fg-quality', 'Finished-goods quality', 'ph-gauge'],
  ]],
]
// Groups a plant user may open; the rest need admin or manager.
export const PLANT_GROUPS = ['Production']
