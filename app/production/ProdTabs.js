import PageHelp from '../PageHelp'
import PageTabs from '../PageTabs'

// Top of every production page: the tabs of the sidebar link it shares (Production, Stock, Reports), then what the
// page is for. missing = migrate-017 not run.
const PAGE = { '': 'plan', dpr: 'dpr', qc: 'qc', fg: 'fg', reports: 'prod-reports' }
const PROD_ON = { '': '/production', dpr: '/production/dpr', qc: '/production/qc', history: '/production/history' }
// Each Production tab shows one step and only the orders at that step, in order from start to finish; this line says
// which. Finished orders move to History.
const JOB = {
  '/production?view=need': ['Plan', 'see what customer orders still need, and create a production order.'],
  '/production': ['Issue RM', 'orders waiting for raw material. Once issued, an order moves to Production entries.'],
  '/production/dpr': ['Enter output', 'orders on the line. Enter what each shift made; the good pieces then wait on FG QC.'],
  '/production/qc': ['Check pieces', 'pass, B-grade or reject the pieces waiting for QC; passed pieces go into FG stock.'],
  '/production/history': ['History', 'finished production orders (done, closed or cancelled). Open one to see its RM issues, entries and QC.'],
}

export default function ProdTabs({ tab, missing, on, counts }) {
  if (tab === 'fg') {
    return (
      <div className="tabs-bar" data-prod="1">
        <PageTabs group="stock" on="/production/fg" label="RM & FG IMS" />
      </div>
    )
  }
  if (tab === 'reports') {
    return (
      <>
        <div className="tabs-bar" data-prod="1">
          <PageTabs group="reports" on="/production/reports" label="Reports" />
        </div>
        <PageHelp page={PAGE[tab]} missing={missing} migration="migrate-017.sql" />
      </>
    )
  }
  const lit = on || PROD_ON[tab] || '/production'
  const job = JOB[lit]
  return (
    <>
      <div className="tabs-bar" data-prod="1">
        <PageTabs group="production" on={lit} counts={counts} label="Production" />
      </div>
      {job && <p className="tab-job"><b>{job[0]}:</b> {job[1]}</p>}
      <PageHelp page={PAGE[tab]} missing={missing} migration="migrate-017.sql" />
    </>
  )
}
