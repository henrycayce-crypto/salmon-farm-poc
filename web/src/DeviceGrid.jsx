import { useState } from 'react'
import Badge from './anvil/Badge.tsx'
import Card from './anvil/Card.tsx'
import { Button } from './anvil/Button.tsx'
import { sendCommand } from './api.js'
import { relativeTime, feedLabel, deviceStatus } from './format.js'

const STATUS_BADGE = {
  online: { colorScheme: 'green', label: 'Online' },
  stale: { colorScheme: 'yellow', label: 'Stale' },
  offline: { colorScheme: 'gray', label: 'Offline' }
}

const CHIP_COLOR = { pending: 'gray', acked: 'blue', completed: 'green', failed: 'red' }

export default function DeviceGrid({ devices, commands, now }) {
  const sorted = [...devices].sort((a, b) => a._id.localeCompare(b._id))
  return (
    <section>
      <h2 className="mb-3 font-aeonik text-sm font-medium uppercase tracking-wider text-foreground-subtle">
        Devices
      </h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-4">
        {sorted.map(device => (
          <DeviceCard
            key={device._id}
            device={device}
            commands={commands.filter(c => c.targetId === device._id)}
            now={now}
          />
        ))}
        {sorted.length === 0 && (
          <p className="text-foreground-subtle">No devices registered yet — start a camera or feeder.</p>
        )}
      </div>
    </section>
  )
}

function DeviceCard({ device, commands, now }) {
  const [error, setError] = useState(null)
  const status = deviceStatus(device, now)
  // Newest first (bridge orders by createdAt DESC); a command still in
  // pending/acked means the device hasn't finished it — hold the buttons.
  const recent = commands.slice(0, 3)
  const inFlight = recent.some(c => c.status === 'pending' || c.status === 'acked')

  const issue = (type, params) => {
    setError(null)
    sendCommand(device._id, type, params).catch(err => setError(err.message))
  }

  return (
    <Card className={status !== 'online' ? 'opacity-65' : undefined}>
      <Card.Body className="p-4">
        <div className="flex items-baseline justify-between gap-2">
          <div>
            <span className="block font-medium">{device._id}</span>
            <span className="text-sm text-foreground-subtle">{device.role} · {device.pen}</span>
          </div>
          <Badge size="xs" colorScheme={STATUS_BADGE[status].colorScheme}>
            {STATUS_BADGE[status].label}
          </Badge>
        </div>

        <dl className="my-3 flex flex-wrap gap-x-5 gap-y-1.5">
          <Reported device={device} />
          <div>
            <dt className="text-xs uppercase tracking-wide text-foreground-subtle">Last seen</dt>
            <dd className="text-sm">{relativeTime(device.lastSeen, now)}</dd>
          </div>
        </dl>

        <div className="flex flex-wrap gap-2">
          <Actions device={device} disabled={status === 'offline' || inFlight} issue={issue} />
        </div>

        {recent.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {recent.map(c => (
              <Badge key={c._id} size="xs" colorScheme={CHIP_COLOR[c.status] ?? 'gray'} title={c.error ?? c._id}>
                {c.type} · {c.status}
              </Badge>
            ))}
          </div>
        )}
        {error && <p className="mt-2 text-sm text-fill-critical">{error}</p>}
      </Card.Body>
    </Card>
  )
}

function Reported({ device }) {
  const r = device.reported ?? {}
  const term = 'text-xs uppercase tracking-wide text-foreground-subtle'
  const value = 'flex items-center gap-2 text-sm'
  if (device.role === 'feeder') {
    return (
      <>
        <div>
          <dt className={term}>Power</dt>
          <dd className={value}>{r.power ?? '—'}{r.dispensing ? ' · dispensing…' : ''}</dd>
        </div>
        <div>
          <dt className={term}>Feed</dt>
          <dd className={value}>{feedLabel(r.feedType)}</dd>
        </div>
        <div>
          <dt className={term}>Hopper</dt>
          <dd className={value}>
            <span
              className="inline-block h-1.5 w-16 overflow-hidden rounded-full bg-background-surface-secondary"
              role="img"
              aria-label={`hopper ${Math.round(r.hopperLevelPct ?? 0)}%`}
            >
              <span
                className="block h-full rounded-full bg-fill-info"
                style={{ width: `${Math.max(0, Math.min(100, r.hopperLevelPct ?? 0))}%` }}
              />
            </span>
            {Math.round(r.hopperLevelPct ?? 0)}%
          </dd>
        </div>
      </>
    )
  }
  if (device.role === 'camera') {
    return (
      <>
        <div>
          <dt className={term}>Detection</dt>
          <dd className={value}>{r.detectionActive ? 'active' : 'paused'}</dd>
        </div>
        <div>
          <dt className={term}>Model</dt>
          <dd className={value}>{r.model ?? '—'}</dd>
        </div>
      </>
    )
  }
  return null
}

function Actions({ device, disabled, issue }) {
  const r = device.reported ?? {}
  if (device.role === 'feeder') {
    const powerOn = r.power === 'on'
    const otherFeed = r.feedType?.includes('4mm') ? 'pellet-6mm-standard' : 'pellet-4mm-standard'
    return (
      <>
        <Button size="xs" variant="outline" disabled={disabled}
          onClick={() => issue('setPower', { power: powerOn ? 'off' : 'on' })}>
          Power {powerOn ? 'off' : 'on'}
        </Button>
        <Button size="xs" variant="outline" disabled={disabled}
          onClick={() => issue('dispenseNow', { grams: 500 })}>
          Dispense 500 g
        </Button>
        <Button size="xs" variant="outline" disabled={disabled}
          onClick={() => issue('setFeedType', { feedType: otherFeed })}>
          Switch to {feedLabel(otherFeed)}
        </Button>
      </>
    )
  }
  if (device.role === 'camera') {
    const active = r.detectionActive === true
    return (
      <Button size="xs" variant="outline" disabled={disabled}
        onClick={() => issue('setDetection', { active: !active })}>
        Detection {active ? 'off' : 'on'}
      </Button>
    )
  }
  return null
}
