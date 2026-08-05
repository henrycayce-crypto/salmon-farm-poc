// Ported from vsc-es webview-ui/presence-graph/connection-line.ts and the
// Bézier helpers in src/presence/NetworkLayoutEngine.ts (Ditto Edge Studio).
//
// One connection between two peers: dash + colour table lookup, quadratic
// Bézier with a perpendicular control point, a perpendicular offset so
// parallel connections between the same pair (LAN + P2P WiFi is the common
// case) stay individually visible, and the cloud-circle decoration.
//
// Omitted from the port: `arcOutward` ring-chord control points — Edge
// Studio needs them for its radial layout; our layout is spatial (pens on
// the aerial photo), so every line uses the perpendicular flavour.

import { CONNECTION_STYLES } from './colors.js'

/**
 * Quadratic Bézier control point PERPENDICULAR to the chord's midpoint —
 * a gentle bow rather than a straight line.
 */
export function perpendicularControlPoint(from, to) {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const distance = Math.hypot(dx, dy)
  const midX = (from.x + to.x) / 2
  const midY = (from.y + to.y) / 2
  if (distance < 0.1) return { x: midX, y: midY }
  const curveAmount = Math.min(distance * 0.15, 60)
  return {
    x: midX + (-dy / distance) * curveAmount,
    y: midY + (dx / distance) * curveAmount
  }
}

/** Sample the quadratic Bézier at s ∈ [0,1] — positions the cloud circles. */
function sampleBezier(from, control, to, s) {
  const u = 1 - s
  return {
    x: u * u * from.x + 2 * u * s * control.x + s * s * to.x,
    y: u * u * from.y + 2 * u * s * control.y + s * s * to.y
  }
}

/** Shift both endpoints perpendicular to the chord, then pick the control. */
function buildPath(from, to, offset) {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const distance = Math.hypot(dx, dy)
  let f = from
  let t = to
  if (offset !== 0 && distance > 0.1) {
    const offsetX = (-dy / distance) * offset
    const offsetY = (dx / distance) * offset
    f = { x: from.x + offsetX, y: from.y + offsetY }
    t = { x: to.x + offsetX, y: to.y + offsetY }
  }
  return { from: f, to: t, control: perpendicularControlPoint(f, t) }
}

/**
 * Draw one connection line.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {{type: string, isCloud: boolean, offset: number, alpha: number}} line
 * @param {{x: number, y: number}} fromPos
 * @param {{x: number, y: number}} toPos
 */
export function drawConnectionLine(ctx, line, fromPos, toPos) {
  const style = CONNECTION_STYLES[line.type] ?? CONNECTION_STYLES.WebSocket
  const { from, to, control } = buildPath(fromPos, toPos, line.offset)

  ctx.save()
  ctx.globalAlpha = Math.max(0, Math.min(1, line.alpha))
  ctx.strokeStyle = style.color
  ctx.lineWidth = 2
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.setLineDash(style.dash)

  ctx.beginPath()
  ctx.moveTo(from.x, from.y)
  ctx.quadraticCurveTo(control.x, control.y, to.x, to.y)
  ctx.stroke()
  ctx.setLineDash([])

  // Cloud connections get small filled circles spaced along the curve at
  // every ~40px. Same convention as SwiftUI's ConnectionLine.addCloudPattern.
  if (line.isCloud) {
    const distance = Math.hypot(to.x - from.x, to.y - from.y)
    const numCircles = Math.max(0, Math.floor(distance / 40))
    if (numCircles > 0) {
      ctx.fillStyle = style.color
      ctx.globalAlpha *= 0.8
      for (let i = 1; i < numCircles; i += 1) {
        const p = sampleBezier(from, control, to, i / numCircles)
        ctx.beginPath()
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }

  ctx.restore()
}
