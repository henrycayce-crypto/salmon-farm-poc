import { useState } from 'react'
import Badge from './anvil/Badge.tsx'
import Card from './anvil/Card.tsx'
import { Button } from './anvil/Button.tsx'
import { acknowledgeAlert } from './api.js'
import { relativeTime } from './format.js'

// Severity always ships icon + label, never color alone.
const SEVERITY = {
  critical: { icon: '✖', label: 'Critical', colorScheme: 'red' },
  warning: { icon: '⚠', label: 'Warning', colorScheme: 'yellow' },
  info: { icon: 'ℹ', label: 'Info', colorScheme: 'blue' }
}

const TYPE_LABEL = { seaLice: 'Sea lice' }

export default function AlertsPanel({ alerts, now }) {
  const sorted = [...alerts].sort((a, b) =>
    (a.acknowledged === b.acknowledged)
      ? b.timestamp.localeCompare(a.timestamp)
      : (a.acknowledged ? 1 : -1)
  )

  return (
    <Card>
      <Card.Body className="p-4">
        <h2 className="mb-3 font-aeonik text-sm font-medium uppercase tracking-wider text-foreground-subtle">
          Alerts
        </h2>
        {sorted.length === 0 && <p className="text-foreground-subtle">No alerts.</p>}
        <ul className="flex flex-col gap-2.5">
          {sorted.map(alert => <AlertRow key={alert._id} alert={alert} now={now} />)}
        </ul>
      </Card.Body>
    </Card>
  )
}

function AlertRow({ alert, now }) {
  const [busy, setBusy] = useState(false)
  const sev = SEVERITY[alert.severity] ?? SEVERITY.info
  const lice = alert.detail?.licePerFish

  const ack = () => {
    setBusy(true)
    // The row flips when acknowledged: true syncs back down the stream —
    // and on the farm side the camera treats it as a delousing order.
    acknowledgeAlert(alert._id).catch(() => setBusy(false))
  }

  return (
    <li className={`flex items-center justify-between gap-3 rounded-lg border border-border-normal px-3 py-2.5 ${alert.acknowledged ? 'opacity-55' : ''}`}>
      <div className="flex min-w-0 flex-col gap-0.5">
        <Badge size="xs" colorScheme={sev.colorScheme} className="self-start">
          <span aria-hidden="true">{sev.icon}</span>&nbsp;{sev.label}
        </Badge>
        <span className="text-sm">
          {TYPE_LABEL[alert.type] ?? alert.type}
          {typeof lice === 'number' ? ` — ${lice.toFixed(2)} lice/fish` : ''}
        </span>
        <span className="text-xs text-foreground-subtle">
          {alert.deviceId} · {alert.pen} · {relativeTime(alert.timestamp, now)}
        </span>
      </div>
      {alert.acknowledged
        ? <span className="whitespace-nowrap text-xs text-foreground-subtle">acked by {alert.acknowledgedBy ?? '—'}</span>
        : <Button size="xs" variant="outline" disabled={busy} onClick={ack}>Acknowledge</Button>}
    </li>
  )
}
