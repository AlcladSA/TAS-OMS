'use client'
import { startTransition, useActionState, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { UnsavedGuard, useRouteFoot } from '../ui'

// A form whose server action returns { error }: the error shows on top and every typed value stays (a plain
// <form action> would reset the fields after the error, so the action is started from onSubmit). On success
// the action redirects. submit = { label, icon, cls }; className styles the form (QC is a card).
// Inside a page dialog (RouteDialog) the submit button moves to the dialog's footer, next to Close, so it is
// always in view instead of at the end of a long scroll.
export default function ActionForm({ action, submit, footLeft = null, className, children }) {
  const [state, formAction, pending] = useActionState(action, null)
  const [submitting, setSubmitting] = useState(null)
  const [clicked, setClicked] = useState(null) // which of several submit buttons was pressed
  const errRef = useRef(null)
  const formRef = useRef(null)
  const id = useId()
  const foot = useRouteFoot(formRef, Boolean(submit))
  useEffect(() => { if (state?.error) errRef.current?.focus() }, [state])
  const send = (e) => {
    e.preventDefault()
    const sub = e.nativeEvent?.submitter || null
    setSubmitting(sub?.name === 'only_row' ? sub.value : 'all')
    setClicked(sub?.value || null)
    const fd = new FormData(e.currentTarget, sub)
    startTransition(() => formAction(fd))
  }
  const bulkPending = pending && submitting === 'all'
  // submit: one button, or a list (e.g. Reject / Pass) whose name + value go with the form.
  const button = submit && [].concat(submit).map((b) => (
    <button key={b.value || b.label} form={id} name={b.name} value={b.value} className={b.cls || 'btn btn-primary btn-lg'} disabled={pending || b.disabled}>
      {bulkPending && (!b.value || b.value === clicked) ? <span className="spin" /> : <i className={`ph ${b.icon}`} />}{bulkPending && (!b.value || b.value === clicked) ? 'Saving…' : b.label}
    </button>
  ))
  return (
    <form id={id} ref={formRef} onSubmit={send} className={className}>
      <UnsavedGuard />
      {state?.error && <div ref={errRef} tabIndex={-1} role="alert" className="banner error shake"><i className="ph ph-warning-circle" /><span><b>Not saved.</b> {state.error}</span></div>}
      {typeof children === 'function' ? children({ pending, submitting }) : children}
      {button && (foot ? createPortal(
        <>
          {footLeft && <div className="foot-acts-left dpr-foot-left">{footLeft}</div>}
          {button}
        </>,
        foot,
      ) : footLeft ? (
        <div className="form-bar" style={{ marginTop: 12 }}>
          <div className="form-bar-total">{footLeft}</div>
          {button}
        </div>
      ) : (
        <div className="row" style={{ justifyContent: 'flex-end', ...(className && { padding: '12px 20px' }) }}>{button}</div>
      ))}
    </form>
  )
}
