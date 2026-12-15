import {useEffect, useRef, useState} from 'react'
import {normalizeIatas, type Region} from '../shared/regions'
import {RetroIcon} from './RetroIcon'

export function RegionPicker({
  items,
  selection,
  ready,
  onApply,
  onClose,
}: {
  items: Region[]
  selection: string
  ready: boolean
  onApply: (scope: string) => void
  onClose: () => void
}) {
  const [all, setAll] = useState(selection === 'all')
  const [selected, setSelected] = useState(
    () =>
      new Set(
        selection === 'all' ? items.map((r) => r.iata) : selection.split(',').filter(Boolean),
      ),
  )
  const dialog = useRef<HTMLElement>(null)
  useEffect(() => {
    const previous = document.activeElement
    const first = dialog.current?.querySelector<HTMLButtonElement>('button')
    first?.focus()
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus()
    }
  }, [])
  const effective = all ? new Set(items.map((r) => r.iata)) : selected
  const toggle = (code: string) => {
    const next = new Set(effective)
    if (next.has(code)) next.delete(code)
    else next.add(code)
    setAll(false)
    setSelected(next)
  }
  const scope = all ? 'all' : normalizeIatas([...selected].join(','))
  return (
    <section
      className="region-picker"
      role="dialog"
      aria-modal="true"
      aria-label="Select regions"
      ref={dialog}
      onKeyDown={(e) => {
        if (e.key !== 'Tab') return
        const buttons = Array.from(
          dialog.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [],
        )
        if (!buttons.length) return
        if (e.shiftKey && document.activeElement === buttons[0]) {
          e.preventDefault()
          buttons.at(-1)?.focus()
        } else if (!e.shiftKey && document.activeElement === buttons.at(-1)) {
          e.preventDefault()
          buttons[0].focus()
        }
      }}
    >
      <div className="region-heading">
        <h2>Regions</h2>
        <button
          className="retro-button"
          type="button"
          aria-label="Close regions"
          title="Close regions"
          onClick={onClose}
        >
          <RetroIcon name="close" />
        </button>
      </div>
      <div className="region-list">
        <button
          type="button"
          className="region-choice region-all"
          aria-pressed={all}
          onClick={() => {
            setAll(!all)
            setSelected(new Set(all ? [] : items.map((r) => r.iata)))
          }}
        >
          <RetroIcon name="all" />
          <strong>All</strong>
          <span>All regions known to Beacon</span>
          <span className="region-tick">{all && <RetroIcon name="check" />}</span>
        </button>
        {items.map((region) => (
          <button
            type="button"
            key={region.iata}
            className="region-choice"
            aria-pressed={effective.has(region.iata)}
            aria-label={region.iata + ' ' + (region.displayName ?? '')}
            onClick={() => toggle(region.iata)}
          >
            <strong>{region.iata}</strong>
            <span>{region.displayName || '—'}</span>
            <span className="region-tick">
              {effective.has(region.iata) && <RetroIcon name="check" />}
            </span>
          </button>
        ))}
        {!items.length && (
          <p>
            {ready ? 'Beacon has no listed regions.' : 'Waiting for Beacon’s region catalogue…'}
          </p>
        )}
      </div>
      <div className="region-actions">
        <span>{all ? 'All regions' : selected.size + ' selected'}</span>
        <button
          className="retro-button"
          type="button"
          aria-label="Apply regions"
          title="Apply regions"
          disabled={!scope}
          onClick={() => scope && onApply(scope)}
        >
          <RetroIcon name="check" />
        </button>
      </div>
    </section>
  )
}
