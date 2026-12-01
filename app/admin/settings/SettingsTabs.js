'use client'
import { useEffect, useRef, useState } from 'react'

export default function SettingsTabs({ tabs, defaultTab = 'company' }) {
  const [activeTab, setActiveTab] = useState(defaultTab)
  const pending = useRef(null)
  const batch = useRef(false)

  // All tabs share one form and hidden panels are display:none, so the browser can't focus an invalid
  // field on another tab and Save did nothing. Open that field's tab, then show the browser's message.
  const onInvalid = (e) => {
    const tab = e.target.closest('[data-tab]')?.dataset.tab
    if (tab && tab !== activeTab) e.preventDefault() // hidden: the browser could only log "not focusable"
    if (batch.current) return // the browser reports every invalid field in one go; only the first matters
    batch.current = true
    setTimeout(() => { batch.current = false })
    if (!tab || tab === activeTab) return
    pending.current = e.target
    setActiveTab(tab)
  }
  useEffect(() => {
    const el = pending.current
    pending.current = null
    if (el) el.reportValidity()
  }, [activeTab])

  return (
    <div className="settings-tabs-wrapper" onInvalidCapture={onInvalid}>
      <nav className="settings-tab-nav" aria-label="Settings categories">
        {tabs.map((t) => {
          const isActive = activeTab === t.id
          return (
            <button
              key={t.id}
              type="button"
              className={`settings-tab-btn${isActive ? ' active' : ''}`}
              onClick={() => setActiveTab(t.id)}
              aria-pressed={isActive}
            >
              <i className={`ph ${t.icon}`} />
              <span>{t.label}</span>
            </button>
          )
        })}
      </nav>

      <div className="settings-panels" style={{ padding: '24px 24px' }}>
        {tabs.map((t) => (
          <div
            key={t.id}
            data-tab={t.id}
            style={{ display: activeTab === t.id ? 'block' : 'none' }}
          >
            {t.description && (
              <div style={{ marginBottom: '20px' }}>
                <p className="muted text-sm m-0">
                  {t.description}
                </p>
              </div>
            )}
            {t.content}
          </div>
        ))}
      </div>
    </div>
  )
}
