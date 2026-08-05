import { useEffect, useState } from 'react'

// The browser's entire knowledge of the backend: one SSE stream. Each named
// event replaces that topic's state wholesale (the bridge always sends the
// full current result set, so there is no diffing to do).
const TOPICS = ['devices', 'batches', 'readings', 'alerts', 'commands', 'presence']

const INITIAL = {
  connected: false,
  devices: [],
  batches: [],
  readings: [],
  alerts: [],
  commands: [],
  presence: { peers: [], edges: [] }
}

export function useFarmStream() {
  const [state, setState] = useState(INITIAL)

  useEffect(() => {
    const stream = new EventSource('/api/events')
    // EventSource reconnects by itself after errors; `connected` only drives
    // the header badge.
    stream.onopen = () => setState(s => ({ ...s, connected: true }))
    stream.onerror = () => setState(s => ({ ...s, connected: false }))
    for (const topic of TOPICS) {
      stream.addEventListener(topic, event => {
        const payload = JSON.parse(event.data)
        setState(s => ({ ...s, [topic]: payload }))
      })
    }
    return () => stream.close()
  }, [])

  return state
}

// Shared clock for staleness checks: re-renders subscribers every few seconds
// so "last seen 12s ago" ages even when no data arrives.
export function useNow(intervalMs = 5000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}
