import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { snapshotPresence } from './presence.js'

/**
 * The bridge: the dashboard agent's facade over Ditto for the browser.
 *
 * The browser never syncs directly (the browser SDK is WebSocket-only and
 * in-memory, which would break the P2P story) — instead it gets a simplified
 * interface:
 *
 *   down  GET  /api/events              one SSE stream, named events per topic
 *                                       (devices, batches, readings, alerts,
 *                                       commands, presence)
 *   up    POST /api/commands            { targetId, type, params } → pending
 *                                       command doc; lifecycle updates flow
 *                                       back down the `commands` topic
 *   up    POST /api/alerts/acknowledge  { alertId } → acknowledged: true
 *   also  GET  /health                  liveness check
 *         GET  /*                       the built React app (web/dist)
 *
 * Facade rules: nothing Ditto-shaped crosses the wire (presence graphs go
 * through snapshotPresence, store items are unwrapped to plain docs), and the
 * bridge translates but never decides — business logic stays in the roles.
 */

// What each SSE topic carries. Readings/alerts/commands are capped so the
// browser gets a recent window, not the collection's unbounded history.
const TOPIC_QUERIES = {
  devices: 'SELECT * FROM devices',
  batches: 'SELECT * FROM batches',
  readings: 'SELECT * FROM readings ORDER BY timestamp DESC LIMIT 400',
  alerts: 'SELECT * FROM alerts ORDER BY timestamp DESC LIMIT 100',
  commands: 'SELECT * FROM commands ORDER BY createdAt DESC LIMIT 50'
}

const PRESENCE_THROTTLE_MS = 1000
const PRESENCE_POLL_MS = 5000
const SSE_KEEPALIVE_MS = 15000
const MAX_BODY_BYTES = 64 * 1024

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.mp4': 'video/mp4',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
  '.woff2': 'font/woff2'
}

/**
 * Start the dashboard's web bridge.
 *
 * @param {import('@dittolive/ditto').Ditto} ditto - the dashboard's peer
 * @param {object} options
 * @param {string} options.deviceId - stamped as sourceId on commands and
 *   acknowledgedBy on alerts
 * @param {number} [options.port]
 * @param {string} [options.distDir] - built front end to serve
 * @returns {import('node:http').Server}
 */
export function startBridge(ditto, {
  deviceId,
  port = 3000,
  distDir = fileURLToPath(new URL('../web/dist', import.meta.url))
} = {}) {
  if (!deviceId) throw new Error('startBridge requires deviceId')

  // Sync scope: the dashboard sees everything (docs/datamodel.md). startDevice
  // registers no subscriptions for the dashboard role, so they live here.
  for (const collection of Object.keys(TOPIC_QUERIES)) {
    ditto.sync.registerSubscription(`SELECT * FROM ${collection}`)
  }

  const clients = new Set()
  const latest = new Map() // topic -> last JSON payload, replayed to new clients

  const broadcast = (topic, payload) => {
    const data = JSON.stringify(payload)
    latest.set(topic, data)
    for (const client of clients) {
      client.write(`event: ${topic}\ndata: ${data}\n\n`)
    }
  }

  for (const [topic, query] of Object.entries(TOPIC_QUERIES)) {
    ditto.store.registerObserver(query, result => {
      broadcast(topic, result.items.map(item => item.value))
    })
  }

  // Presence has two sources. The observer reacts quickly to P2P churn
  // (throttled, since it fires rapidly while connections form). But the SDK
  // does not fire it for everything we display — verified 2026-08-05: on a
  // network with no P2P events the graph froze at its startup snapshot while
  // the local peer's cloud link came up, leaving the UI's cloud badge stale.
  // A slow poll of ditto.presence.graph backstops it; unchanged snapshots
  // are not re-broadcast.
  const publishPresence = graph => {
    const payload = snapshotPresence(graph)
    if (JSON.stringify(payload) !== latest.get('presence')) {
      broadcast('presence', payload)
    }
  }
  let latestGraph = null
  let presenceTimer = null
  ditto.presence.observe(graph => {
    latestGraph = graph
    if (presenceTimer) return
    presenceTimer = setTimeout(() => {
      presenceTimer = null
      publishPresence(latestGraph)
    }, PRESENCE_THROTTLE_MS)
  })
  const presencePoll = setInterval(
    () => publishPresence(ditto.presence.graph),
    PRESENCE_POLL_MS
  )

  // Proxies and some browsers drop quiet SSE connections; comment lines are
  // ignored by EventSource but keep the pipe warm.
  const keepalive = setInterval(() => {
    for (const client of clients) client.write(': keepalive\n\n')
  }, SSE_KEEPALIVE_MS)

  const server = createServer((req, res) => {
    route(req, res).catch(err => {
      console.error(`[bridge] ${req.method} ${req.url}:`, err.message ?? err)
      if (!res.headersSent) sendJson(res, 500, { error: 'internal error' })
    })
  })

  async function route(req, res) {
    const { pathname } = new URL(req.url, 'http://localhost')

    if (req.method === 'GET' && pathname === '/api/events') {
      return openEventStream(res)
    }
    if (req.method === 'POST' && pathname === '/api/commands') {
      return createCommand(req, res)
    }
    if (req.method === 'POST' && pathname === '/api/alerts/acknowledge') {
      return acknowledgeAlert(req, res)
    }
    if (req.method === 'GET' && pathname === '/health') {
      return sendJson(res, 200, { ok: true, deviceId, clients: clients.size })
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      return serveStatic(res, pathname)
    }
    sendJson(res, 405, { error: 'method not allowed' })
  }

  function openEventStream(res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive'
    })
    // A late-joining browser catches up from the cached payloads immediately
    // instead of waiting for each topic's next change.
    for (const [topic, data] of latest) {
      res.write(`event: ${topic}\ndata: ${data}\n\n`)
    }
    clients.add(res)
    res.on('close', () => clients.delete(res))
  }

  async function createCommand(req, res) {
    const body = await readJsonBody(req)
    const { targetId, type, params } = body ?? {}
    if (typeof targetId !== 'string' || !targetId || typeof type !== 'string' || !type) {
      return sendJson(res, 400, { error: 'targetId and type are required strings' })
    }

    // Shape per docs/datamodel.md; the target device walks status through
    // pending → acked → completed | failed.
    const command = {
      _id: `cmd-${randomUUID().slice(0, 8)}`,
      targetId,
      sourceId: deviceId,
      type,
      params: params ?? {},
      status: 'pending',
      createdAt: new Date().toISOString(),
      completedAt: null,
      error: null
    }
    await ditto.store.execute('INSERT INTO commands DOCUMENTS (:command)', { command })
    sendJson(res, 201, { id: command._id })
  }

  async function acknowledgeAlert(req, res) {
    const body = await readJsonBody(req)
    const { alertId } = body ?? {}
    if (typeof alertId !== 'string' || !alertId) {
      return sendJson(res, 400, { error: 'alertId is a required string' })
    }
    await ditto.store.execute(
      'UPDATE alerts SET acknowledged = true, acknowledgedBy = :by WHERE _id = :id',
      { by: deviceId, id: alertId }
    )
    sendJson(res, 200, { ok: true })
  }

  async function serveStatic(res, pathname) {
    // Re-parsing through URL collapses any ../ segments before the path
    // touches the filesystem.
    const safe = new URL(pathname, 'http://localhost').pathname
    const rel = safe === '/' ? '/index.html' : safe
    try {
      const content = await readFile(`${distDir}${rel}`)
      res.writeHead(200, {
        'Content-Type': CONTENT_TYPES[extname(rel)] ?? 'application/octet-stream'
      })
      res.end(content)
    } catch {
      if (rel === '/index.html') {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('Front end not built yet — run: npm run build --prefix web\n')
      } else {
        sendJson(res, 404, { error: 'not found' })
      }
    }
  }

  server.listen(port, () => {
    console.log(`[bridge] dashboard UI at http://localhost:${port}`)
  })
  server.on('close', () => {
    clearInterval(keepalive)
    clearInterval(presencePoll)
  })

  return server
}

function sendJson(res, status, payload) {
  res.writeHead(status, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify(payload))
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', chunk => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks)) : null)
      } catch {
        reject(new Error('invalid JSON body'))
      }
    })
    req.on('error', reject)
  })
}
