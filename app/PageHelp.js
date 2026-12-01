// Only the admin's "migration not run yet" warning; the "How this page works" help was removed at the user's request.
export default function PageHelp({ missing, migration }) {
  if (!missing) return null
  return (
    <div className="banner warn mb-16">
      <i className="ph ph-warning" /><span>This part isn't set up yet: run <b>supabase/{migration}</b> in Supabase → SQL Editor.</span>
    </div>
  )
}
