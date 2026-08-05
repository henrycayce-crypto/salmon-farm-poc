// Tiny formatting helpers shared by the components.

export function relativeTime(iso, now) {
  if (!iso) return 'never'
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000))
  if (seconds < 60) return `${seconds}s ago`
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`
  return `${Math.round(seconds / 3600)}h ago`
}

// 'pellet-4mm-standard' → '4mm pellet'
export function feedLabel(feedType) {
  const size = feedType?.match(/(\d+mm)/)?.[1]
  return size ? `${size} pellet` : feedType ?? '—'
}

// A device is stale when its heartbeat (5s) has missed ~3 beats.
export const STALE_MS = 15000

export function deviceStatus(device, now) {
  if (device.online === false) return 'offline'
  if (now - Date.parse(device.lastSeen) > STALE_MS) return 'stale'
  return 'online'
}
