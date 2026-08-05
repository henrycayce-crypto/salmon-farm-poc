import { useEffect, useRef } from 'react'
import { CONNECTION_STYLES } from './mesh/colors.js'
import { drawConnectionLine } from './mesh/connectionLine.js'
import { drawPeerNode, pillContainsPoint } from './mesh/peerNode.js'

// The mesh map: live presence drawn over the farm's aerial photo. Rendering
// (pills, dashed Bézier connections, cloud circles, legend order) and node
// dragging are ported from Ditto Edge Studio so both clients show the same
// mesh the same way; the LAYOUT is ours — spatial, not radial. Devices
// anchor to their pen's position in the photo, the dashboard ("Me") sits at
// the boat, and the synthesized Ditto Cloud pill hangs top-right, connected
// to every peer whose isConnectedToDittoServer flag is up. Any pill can be
// dragged elsewhere (stored per-browser); double-click snaps it back.

// Normalized [x, y] anchors measured off assets/farm-aerial.png:
// pens 1-5 across the top row, 6-10 across the bottom, boat top-centre.
const PEN_ANCHORS = {
  'pen-1': [0.12, 0.37], 'pen-2': [0.31, 0.37], 'pen-3': [0.50, 0.37],
  'pen-4': [0.69, 0.37], 'pen-5': [0.88, 0.37],
  'pen-6': [0.12, 0.74], 'pen-7': [0.31, 0.74], 'pen-8': [0.50, 0.74],
  'pen-9': [0.69, 0.74], 'pen-10': [0.88, 0.74]
}
const BOAT_ANCHOR = [0.50, 0.135] // just below the boat's hull
const CLOUD_ANCHOR = [0.90, 0.07] // open water, top-right
const UNKNOWN_ROW_Y = 0.94 // peers with no pen metadata park along the bottom

// A dropped edge stays visible (faded) this long before disappearing, so
// presence churn doesn't make the map flicker. Same idea as Draper TAK's
// 15-second reconnecting grace period.
const EDGE_GRACE_MS = 15000
const GRACE_ALPHA = 0.35

const PARALLEL_EDGE_GAP = 14 // px between parallel lines of one peer pair

// Dragged pill positions survive reloads, per browser.
const OVERRIDES_KEY = 'meshmap-node-overrides'

export default function MeshMap({ presence, now }) {
  const wrapRef = useRef(null)
  const canvasRef = useRef(null)
  // Dropped-edge memory for the grace period: key → { line, lastSeen }.
  const graceRef = useRef(new Map())
  // label → normalized [x, y] where the user dragged that pill.
  const overridesRef = useRef(loadOverrides())
  // Last laid-out nodes, for hit-testing pointer events between renders.
  const nodesRef = useRef(new Map())
  const dragRef = useRef(null)

  const redraw = () => {
    nodesRef.current = render(
      canvasRef.current, wrapRef.current, presence,
      graceRef.current, overridesRef.current, Date.now()
    )
  }

  useEffect(() => {
    redraw()
    const observer = new ResizeObserver(redraw)
    observer.observe(wrapRef.current)
    return () => observer.disconnect()
  }, [presence, now])

  // --- dragging (Edge Studio behaviour: grab a pill, put it anywhere) -----

  const localPoint = event => {
    const rect = canvasRef.current.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  const nodeAt = point => {
    const ctx = canvasRef.current.getContext('2d')
    // Later-drawn pills sit on top, so hit-test in reverse draw order.
    const entries = [...nodesRef.current.entries()].reverse()
    for (const [key, node] of entries) {
      const text = node.isLocal ? 'Me' : node.label
      if (pillContainsPoint(ctx, text, node.position, point)) return key
    }
    return null
  }

  const onPointerDown = event => {
    const point = localPoint(event)
    const key = nodeAt(point)
    if (!key) return
    const node = nodesRef.current.get(key)
    dragRef.current = {
      key,
      dx: node.position.x - point.x, // keep the grab point under the cursor
      dy: node.position.y - point.y
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const onPointerMove = event => {
    const canvas = canvasRef.current
    const point = localPoint(event)
    const drag = dragRef.current
    if (!drag) {
      canvas.style.cursor = nodeAt(point) ? 'grab' : 'default'
      return
    }
    overridesRef.current[drag.key] = [
      clamp01((point.x + drag.dx) / canvas.clientWidth),
      clamp01((point.y + drag.dy) / canvas.clientHeight)
    ]
    redraw()
  }

  const onPointerUp = () => {
    if (!dragRef.current) return
    dragRef.current = null
    saveOverrides(overridesRef.current)
  }

  const onDoubleClick = event => {
    const key = nodeAt(localPoint(event))
    if (!key || !(key in overridesRef.current)) return
    delete overridesRef.current[key] // snap back to the pen/boat anchor
    saveOverrides(overridesRef.current)
    redraw()
  }

  return (
    <section ref={wrapRef} className="relative touch-none overflow-hidden rounded-xl border border-border-normal">
      {/* Looping aerial video, baked as a ping-pong (6s forward + the same
          6s reversed, concatenated) so the loop has no seam — it reverses
          direction instead of cutting. Same scene/framing as farm-aerial.png,
          which doubles as the poster so the map paints instantly. Muted +
          playsInline are what allow autoplay in every browser. */}
      <video
        src="/farm-aerial.mp4"
        poster="/farm-aerial.png"
        autoPlay
        loop
        muted
        playsInline
        aria-label="Aerial view of the salmon farm: ten circular pens and the service boat"
        className="pointer-events-none block w-full select-none"
      />
      <canvas
        ref={canvasRef}
        className="absolute inset-0 h-full w-full"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={onDoubleClick}
      />
      <Legend />
      <div className="absolute right-3 top-3 rounded-lg bg-black/60 px-3 py-1.5 text-sm text-white">
        {presence.peers.length} peer(s) · {presence.edges.length} link(s)
      </div>
    </section>
  )
}

// Legend, bottom-left, in Edge Studio's order. SVG swatches reuse the exact
// color + dash values the canvas strokes with.
function Legend() {
  return (
    <div className="pointer-events-none absolute bottom-3 left-3 rounded-lg bg-black/60 px-3 py-2">
      <p className="mb-1 text-[0.65rem] font-semibold uppercase tracking-wider text-white/70">
        Connection types
      </p>
      <ul className="flex flex-col gap-0.5">
        {Object.values(CONNECTION_STYLES).map(style => (
          <li key={style.label} className="flex items-center gap-2 text-xs text-white">
            <svg width="44" height="6" aria-hidden="true">
              <circle cx="3" cy="3" r="2.5" fill={style.color} />
              <line
                x1="9" y1="3" x2="44" y2="3"
                stroke={style.color} strokeWidth="2"
                strokeDasharray={style.dash.join(' ')}
              />
            </svg>
            {style.label}
          </li>
        ))}
      </ul>
    </div>
  )
}

// --- layout + drawing (plain functions, no React below this line) ---------

function clamp01(v) {
  return Math.max(0, Math.min(1, v))
}

function loadOverrides() {
  try {
    return JSON.parse(localStorage.getItem(OVERRIDES_KEY)) ?? {}
  } catch {
    return {}
  }
}

function saveOverrides(overrides) {
  localStorage.setItem(OVERRIDES_KEY, JSON.stringify(overrides))
}

function render(canvas, wrap, presence, grace, overrides, nowMs) {
  if (!canvas || !wrap) return new Map()
  const cssW = wrap.clientWidth
  const cssH = wrap.clientHeight
  if (cssW === 0 || cssH === 0) return new Map()

  const dpr = window.devicePixelRatio || 1
  canvas.width = cssW * dpr
  canvas.height = cssH * dpr
  const ctx = canvas.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, cssW, cssH)

  const at = ([nx, ny]) => ({ x: nx * cssW, y: ny * cssH })
  const nodes = layoutNodes(presence.peers, at, overrides)
  const cloudUp = presence.peers.some(p => p.connectedToCloud)
  if (cloudUp) {
    nodes.set('__cloud__', {
      label: 'Ditto Cloud',
      isLocal: false,
      position: at(overrides.__cloud__ ?? CLOUD_ANCHOR)
    })
  }

  const lines = buildLines(presence, grace, nowMs)

  for (const line of lines) {
    const from = nodes.get(line.between[0])
    const to = nodes.get(line.between[1])
    if (from && to) drawConnectionLine(ctx, line, from.position, to.position)
  }
  for (const node of nodes.values()) {
    drawPeerNode(ctx, { ...node, alpha: 1 })
  }
  return nodes
}

// Anchor every peer to the photo: local at the boat, devices at their pen
// (fanned horizontally when a pen holds several), the rest parked along the
// bottom so an unidentified peer is still visible (Draper TAK keeps its
// unknown peers in a separate section for the same reason). A user-dragged
// override beats the anchor. Nodes are keyed by peer label — the same string
// presence edges reference.
function layoutNodes(peers, at, overrides) {
  const nodes = new Map()
  const byPen = new Map()
  const unknown = []

  const place = (peer, fallback) => {
    nodes.set(peer.label, {
      label: peer.label,
      isLocal: peer.isLocal,
      position: at(overrides[peer.label] ?? fallback)
    })
  }

  for (const peer of peers) {
    if (peer.isLocal) {
      place(peer, BOAT_ANCHOR)
    } else if (PEN_ANCHORS[peer.pen]) {
      const group = byPen.get(peer.pen) ?? []
      group.push(peer)
      byPen.set(peer.pen, group)
    } else {
      unknown.push(peer)
    }
  }

  for (const [pen, group] of byPen) {
    const [nx, ny] = PEN_ANCHORS[pen]
    group.forEach((peer, i) => {
      const fan = (i - (group.length - 1) / 2) * 0.075
      place(peer, [nx + fan, ny])
    })
  }

  unknown.forEach((peer, i) => {
    place(peer, [0.30 + i * 0.14, UNKNOWN_ROW_Y])
  })

  return nodes
}

// Live edges + synthesized cloud edges + recently-dropped edges (grace).
// Parallel connections between one pair get symmetric perpendicular offsets
// so LAN and P2P WiFi don't draw on top of each other (Edge Studio's trick).
function buildLines(presence, grace, nowMs) {
  const live = presence.edges.map(edge => ({
    between: [...edge.between].sort(),
    type: edge.type,
    isCloud: false
  }))
  for (const peer of presence.peers) {
    if (peer.connectedToCloud) {
      live.push({ between: [peer.label, '__cloud__'], type: 'Cloud', isCloud: true })
    }
  }

  // Grace bookkeeping: refresh live keys, then resurrect the recently lost.
  const keyOf = line => `${line.between[0]}|${line.between[1]}|${line.type}`
  const liveKeys = new Set()
  for (const line of live) {
    liveKeys.add(keyOf(line))
    grace.set(keyOf(line), { line, lastSeen: nowMs })
  }
  const lines = live.map(line => ({ ...line, alpha: 1 }))
  for (const [key, entry] of grace) {
    if (liveKeys.has(key)) continue
    if (nowMs - entry.lastSeen > EDGE_GRACE_MS) {
      grace.delete(key)
    } else {
      lines.push({ ...entry.line, alpha: GRACE_ALPHA })
    }
  }

  // Symmetric offsets per peer pair: 1 line → 0; 2 → ±7; 3 → -14/0/+14 …
  const byPair = new Map()
  for (const line of lines) {
    const pair = `${line.between[0]}|${line.between[1]}`
    const group = byPair.get(pair) ?? []
    group.push(line)
    byPair.set(pair, group)
  }
  for (const group of byPair.values()) {
    group.forEach((line, i) => {
      line.offset = (i - (group.length - 1) / 2) * PARALLEL_EDGE_GAP
    })
  }

  return lines
}
