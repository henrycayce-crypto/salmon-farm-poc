// The "up" half of the bridge facade: two POSTs. Responses matter little —
// real feedback (command lifecycle, alert state) comes back down the SSE
// stream like any other synced data.

export async function sendCommand(targetId, type, params = {}) {
  const res = await fetch('/api/commands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetId, type, params })
  })
  if (!res.ok) throw new Error(`command rejected (${res.status})`)
  return res.json()
}

export async function acknowledgeAlert(alertId) {
  const res = await fetch('/api/alerts/acknowledge', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ alertId })
  })
  if (!res.ok) throw new Error(`acknowledge failed (${res.status})`)
  return res.json()
}
