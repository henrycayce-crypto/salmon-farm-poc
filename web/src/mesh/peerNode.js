// Ported from vsc-es webview-ui/presence-graph/peer-node.ts (Ditto Edge
// Studio). Pill-shaped peer node: width derived from the label's measured
// pixel width (cached per key), pill height 22.5, padding 11.25, font size 9
// — same dimensions as the SwiftUI client.
//
// Omitted from the port: hover highlight and the appear animation
// (alpha/scale arrive as plain values).

import { NODE_LOCAL_FILL, NODE_REMOTE_FILL, NODE_TEXT_COLOR, NODE_STROKE_ALPHA } from './colors.js'

const PILL_HEIGHT = 22.5
const PILL_PADDING = 11.25
const FONT = 'bold 9px Helvetica, Arial, sans-serif'

// Width-cache: label → measured pill width. measureText is comparatively
// expensive and labels are stable per peer.
const widthCache = new Map()

export function measurePillWidth(ctx, text) {
  const cached = widthCache.get(text)
  if (cached !== undefined) return cached
  ctx.save()
  ctx.font = FONT
  const w = ctx.measureText(text).width + PILL_PADDING * 2
  ctx.restore()
  widthCache.set(text, w)
  return w
}

/**
 * True iff `point` falls inside the pill rectangle of a node drawn with
 * `text` at `position` (Edge Studio's pillContainsPoint: the rounded
 * corners don't matter for hit-testing at this size).
 */
export function pillContainsPoint(ctx, text, position, point) {
  const halfWidth = measurePillWidth(ctx, text) / 2
  const halfHeight = PILL_HEIGHT / 2
  return Math.abs(point.x - position.x) <= halfWidth
    && Math.abs(point.y - position.y) <= halfHeight
}

/**
 * Render one pill at `node.position`.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {{label: string, isLocal: boolean, position: {x,y}, alpha: number}} node
 */
export function drawPeerNode(ctx, node) {
  const text = node.isLocal ? 'Me' : node.label
  const fillBase = node.isLocal ? NODE_LOCAL_FILL : NODE_REMOTE_FILL
  const w = measurePillWidth(ctx, text)
  const h = PILL_HEIGHT
  const r = h / 2

  ctx.save()
  ctx.globalAlpha = Math.max(0, Math.min(1, node.alpha ?? 1))
  ctx.translate(node.position.x, node.position.y)

  // Rounded rectangle path centred at origin; corners are full half-height
  // radii so the pill ends are perfect semicircles.
  ctx.beginPath()
  ctx.moveTo(-w / 2 + r, -h / 2)
  ctx.lineTo(w / 2 - r, -h / 2)
  ctx.arc(w / 2 - r, 0, r, -Math.PI / 2, Math.PI / 2)
  ctx.lineTo(-w / 2 + r, h / 2)
  ctx.arc(-w / 2 + r, 0, r, Math.PI / 2, -Math.PI / 2)
  ctx.closePath()

  ctx.fillStyle = fillBase
  ctx.globalAlpha *= 0.9 // idle fill alpha (matches SwiftUI)
  ctx.fill()

  // Stroke at 80% of the fill alpha, lineWidth 2 (matches SwiftUI).
  ctx.globalAlpha = 0.9 * NODE_STROKE_ALPHA
  ctx.strokeStyle = fillBase
  ctx.lineWidth = 2
  ctx.stroke()

  // Label — white bold text, centred both ways.
  ctx.globalAlpha = 1
  ctx.fillStyle = NODE_TEXT_COLOR
  ctx.font = FONT
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, 0, 0)

  ctx.restore()
}
