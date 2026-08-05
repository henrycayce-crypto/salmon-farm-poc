import { useEffect, useRef, useState } from 'react'
import Card from './anvil/Card.tsx'
import { feedLabel } from './format.js'

// Live telemetry: the camera's fishActivity line with feeder dispense events
// marked along the baseline — the farm's sense → react loop as a picture.
// Hand-rolled SVG (no chart lib; the offline demo ships everything local).
//
// Chart colors are the dataviz reference palette's first two light-mode
// categorical slots, used in documented order (validated set — see the
// palette reference): slot 1 blue = activity, slot 2 orange = dispense.
const SERIES = ['#2a78d6', '#1baf7a', '#e87ba4'] // per-camera line colors
const DISPENSE = '#eb6834'

const WINDOW_MS = 5 * 60 * 1000 // rolling 5-minute view
const GAP_MS = 15000 // >15s without readings = camera quiet → break the line
const HEIGHT = 220
const PAD = { top: 12, right: 12, bottom: 28, left: 40 }

export default function TelemetryChart({ readings, now }) {
  const wrapRef = useRef(null)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState(null)

  useEffect(() => {
    const observer = new ResizeObserver(entries => {
      setWidth(entries[0].contentRect.width)
    })
    observer.observe(wrapRef.current)
    return () => observer.disconnect()
  }, [])

  const xMax = now
  const xMin = now - WINDOW_MS
  const plotW = Math.max(0, width - PAD.left - PAD.right)
  const plotH = HEIGHT - PAD.top - PAD.bottom
  const x = t => PAD.left + ((t - xMin) / WINDOW_MS) * plotW
  const y = v => PAD.top + (1 - v) * plotH

  const { series, dispenses, statusAt } = prepare(readings, xMin, xMax)
  const hasData = series.some(s => s.points.length > 0)

  const onMove = event => {
    const rect = wrapRef.current.getBoundingClientRect()
    const px = event.clientX - rect.left
    let best = null
    for (const s of series) {
      for (const p of s.points) {
        const d = Math.abs(x(p.t) - px)
        if (!best || d < best.d) best = { d, point: p, color: s.color }
      }
    }
    setHover(best && best.d < 40 ? best : null)
  }

  return (
    <Card>
      <Card.Body className="p-4">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-aeonik text-sm font-medium uppercase tracking-wider text-foreground-subtle">
            Fish activity
          </h2>
          <div className="flex items-center gap-4 text-xs text-foreground-subtle">
            <span className="flex items-center gap-1.5">
              <svg width="18" height="4" aria-hidden="true"><line x1="0" y1="2" x2="18" y2="2" stroke={SERIES[0]} strokeWidth="2" /></svg>
              activity (0–1)
            </span>
            <span className="flex items-center gap-1.5">
              <svg width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="4" fill={DISPENSE} /></svg>
              feed dispensed
            </span>
          </div>
        </div>

        <div ref={wrapRef} className="relative" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          {width > 0 && (
            <svg width={width} height={HEIGHT} role="img" aria-label="Fish activity over the last five minutes with feed dispense events">
              {/* recessive grid: hairlines at quarter values, labels in muted ink */}
              {[0, 0.25, 0.5, 0.75, 1].map(v => (
                <g key={v}>
                  <line x1={PAD.left} x2={width - PAD.right} y1={y(v)} y2={y(v)}
                    className="stroke-border-normal" strokeWidth="1" />
                  <text x={PAD.left - 6} y={y(v) + 3} textAnchor="end"
                    className="fill-foreground-subtle" fontSize="10" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {v}
                  </text>
                </g>
              ))}
              {timeTicks(xMin, xMax).map(t => (
                <text key={t} x={x(t)} y={HEIGHT - 10} textAnchor="middle"
                  className="fill-foreground-subtle" fontSize="10" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </text>
              ))}

              {/* activity lines, one per camera, broken where the camera went quiet */}
              {series.map(s =>
                s.segments.map((seg, i) => (
                  <polyline key={`${s.deviceId}-${i}`} fill="none" stroke={s.color} strokeWidth="2"
                    strokeLinejoin="round" strokeLinecap="round"
                    points={seg.map(p => `${x(p.t)},${y(p.v)}`).join(' ')} />
                ))
              )}

              {/* dispense events: markers on the baseline (events, not values —
                  grams don't share the 0-1 axis, and one axis is the rule) */}
              {dispenses.map(d => (
                <circle key={d._id} cx={x(d.t)} cy={y(0)} r="4.5" fill={DISPENSE}
                  className="stroke-background-surface" strokeWidth="2" />
              ))}

              {/* hover crosshair */}
              {hover && (
                <g>
                  <line x1={x(hover.point.t)} x2={x(hover.point.t)} y1={PAD.top} y2={y(0)}
                    className="stroke-border-strong" strokeWidth="1" strokeDasharray="3 3" />
                  <circle cx={x(hover.point.t)} cy={y(hover.point.v)} r="4" fill={hover.color}
                    className="stroke-background-surface" strokeWidth="2" />
                </g>
              )}
            </svg>
          )}

          {!hasData && (
            <p className="absolute inset-0 flex items-center justify-center text-sm text-foreground-subtle">
              No activity readings in the last 5 minutes — start a camera.
            </p>
          )}

          {hover && (
            <div
              className="pointer-events-none absolute z-10 -translate-x-1/2 rounded-md border border-border-normal bg-background-surface px-2.5 py-1.5 text-xs shadow-lg"
              style={{ left: x(hover.point.t), top: Math.max(0, y(hover.point.v) - 58) }}
            >
              <div className="font-medium" style={{ fontVariantNumeric: 'tabular-nums' }}>
                activity {hover.point.v.toFixed(2)}
                {statusAt(hover.point.t) ? ` · ${statusAt(hover.point.t)}` : ''}
              </div>
              <div className="text-foreground-subtle" style={{ fontVariantNumeric: 'tabular-nums' }}>
                {hover.point.deviceId} · {new Date(hover.point.t).toLocaleTimeString()}
              </div>
            </div>
          )}
        </div>
      </Card.Body>
    </Card>
  )
}

// Shape the raw readings window into per-camera line segments + dispense
// events + a status lookup for the tooltip. Pure data work, no rendering.
function prepare(readings, xMin, xMax) {
  const inWindow = r => {
    const t = Date.parse(r.timestamp)
    return t >= xMin && t <= xMax
  }

  const byDevice = new Map()
  const statuses = []
  const dispenses = []
  for (const r of readings) {
    if (!inWindow(r)) continue
    const t = Date.parse(r.timestamp)
    if (r.kind === 'fishActivity') {
      const list = byDevice.get(r.deviceId) ?? []
      list.push({ t, v: r.value, deviceId: r.deviceId })
      byDevice.set(r.deviceId, list)
    } else if (r.kind === 'feedingStatus') {
      statuses.push({ t, v: r.value })
    } else if (r.kind === 'dispense') {
      dispenses.push({ _id: r._id, t })
    }
  }

  const series = [...byDevice.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([deviceId, points], i) => {
      points.sort((a, b) => a.t - b.t)
      const segments = []
      let current = []
      for (const p of points) {
        if (current.length && p.t - current[current.length - 1].t > GAP_MS) {
          segments.push(current)
          current = []
        }
        current.push(p)
      }
      if (current.length) segments.push(current)
      return { deviceId, points, segments, color: SERIES[i % SERIES.length] }
    })

  statuses.sort((a, b) => a.t - b.t)
  const statusAt = t => {
    let value = null
    for (const s of statuses) {
      if (s.t > t + 2000) break
      value = s.v
    }
    return value
  }

  return { series, dispenses, statusAt }
}

// Round minute marks across the window (about one tick per minute).
function timeTicks(xMin, xMax) {
  const ticks = []
  const first = Math.ceil(xMin / 60000) * 60000
  for (let t = first; t <= xMax; t += 60000) ticks.push(t)
  return ticks
}
