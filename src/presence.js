/**
 * Presence: translating Ditto's peer graph into the farm's terms.
 *
 * Built in steps (currently: snapshot):
 *   1. verify   — API surface checked against ditto.d.ts + a live probe;
 *                 findings recorded in PROJECT_CONTEXT.md
 *   2. identity — the runtime announces {deviceId, role, pen} as peer
 *                 metadata (src/runtime.js)
 *   3. snapshot — pure translator: raw graph → clean peers + deduped edges
 *   4. terminal — live pretty-printed mesh view
 *
 * Design decisions (agreed 2026-07-29):
 * - The viewer mirrors the SDK's graph: the Big Peer is NOT in it, so we
 *   don't synthesize one. Cloud connectivity is what the SDK gives us — a
 *   per-peer boolean (`isConnectedToDittoServer`) — exposed as a flag.
 * - Every connection appears in BOTH endpoints' connections arrays, so
 *   edges are deduped by the connection's deterministic `id`.
 */

/**
 * Translate a Ditto presence graph into plain data for any renderer
 * (terminal view now, web mesh view in Phase 2). Pure function: no Ditto
 * calls, safe to feed fixtures in tests.
 *
 * @param {import('@dittolive/ditto').PresenceGraph} graph
 * @returns {{ peers: object[], edges: object[] }} peers (local first) and
 *   deduped edges with endpoints resolved to peer labels
 */
export function snapshotPresence(graph) {
  const all = [graph.localPeer, ...graph.remotePeers]

  // Peer metadata can lag a peer's first appearance in the graph, so labels
  // fall back from deviceId to hostname + shortened peer key.
  const labels = new Map(all.map(peer => [peer.peerKey, labelFor(peer)]))

  const peers = all.map((peer, index) => ({
    label: labelFor(peer),
    deviceId: peer.peerMetadata?.deviceId ?? null,
    role: peer.peerMetadata?.role ?? null,
    pen: peer.peerMetadata?.pen ?? null,
    deviceName: peer.deviceName,
    peerKey: peer.peerKey,
    connectedToCloud: peer.isConnectedToDittoServer === true,
    isLocal: index === 0
  }))

  const edges = []
  const seenIds = new Set()
  for (const peer of all) {
    for (const connection of peer.connections) {
      if (seenIds.has(connection.id)) continue
      seenIds.add(connection.id)
      edges.push({
        type: connection.connectionType,
        between: [
          labels.get(connection.peer1) ?? shortKey(connection.peer1),
          labels.get(connection.peer2) ?? shortKey(connection.peer2)
        ]
      })
    }
  }

  return { peers, edges }
}

// --- step 4: terminal view ---------------------------------------------------

// The SDK's transport names, in the farm demo's vocabulary.
const TYPE_NAMES = {
  AccessPoint: 'LAN',
  P2PWiFi: 'AWDL',
  Bluetooth: 'BLE',
  WebSocket: 'WebSocket'
}

const PRINT_THROTTLE_MS = 1000

/**
 * Live mesh view in the terminal: prints the translated snapshot whenever
 * presence changes, at most once a second (presence fires rapidly while
 * connections churn).
 *
 * @param {import('@dittolive/ditto').Ditto} ditto
 * @returns the presence observer — call `.stop()` to end the view
 */
export function startPresenceView(ditto) {
  let latestGraph = null
  let timer = null

  return ditto.presence.observe(graph => {
    latestGraph = graph
    if (timer) return
    timer = setTimeout(() => {
      timer = null
      printMesh(snapshotPresence(latestGraph))
    }, PRINT_THROTTLE_MS)
  })
}

function printMesh({ peers, edges }) {
  const time = new Date().toISOString().slice(11, 19)
  const lines = [`── mesh @ ${time} ── ${peers.length} peer(s), ${edges.length} link(s)`]

  for (const peer of peers) {
    const who = peer.role ? `${peer.role}, ${peer.pen}` : 'identity not synced yet'
    const cloud = peer.connectedToCloud ? 'cloud ✓' : 'cloud ✗'
    const me = peer.isLocal ? '  ← this peer' : ''
    lines.push(`   ${peer.label.padEnd(24)} ${who.padEnd(22)} ${cloud}${me}`)
  }
  for (const edge of edges) {
    const type = TYPE_NAMES[edge.type] ?? edge.type
    lines.push(`   ${edge.between[0]} ⇆ ${edge.between[1]}   ${type}`)
  }

  console.log(lines.join('\n'))
}

function labelFor(peer) {
  return peer.peerMetadata?.deviceId
    ?? `${peer.deviceName} (${shortKey(peer.peerKey)})`
}

function shortKey(peerKey) {
  return peerKey ? `${peerKey.slice(0, 8)}…` : '?'
}
