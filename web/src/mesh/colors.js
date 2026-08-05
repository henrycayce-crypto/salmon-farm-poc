// Ported from vsc-es webview-ui/presence-graph/colors.ts (Ditto Edge Studio).
//
// Connection-type colour + dash-pattern table. Values are kept IDENTICAL to
// Edge Studio (which keeps them identical to the SwiftUI client) so every
// Ditto client on screen during a demo renders the same mesh the same way.
//
// Dash patterns are accessibility-first: each connection type has both a
// distinct colour AND a distinct dash pattern, so the graph stays readable
// for colour-blind users.

export const CONNECTION_STYLES = {
  // Bluetooth — short dashes, blue (matches SwiftUI .systemBlue).
  Bluetooth: { color: '#007AFF', dash: [3, 2], label: 'Bluetooth' },
  // LAN — very long dashes so it reads distinctly from P2P WiFi.
  AccessPoint: { color: '#34C759', dash: [16, 3], label: 'LAN' },
  // Peer-to-peer WiFi — saturated red, mid-length dashes.
  P2PWiFi: { color: '#C71939', dash: [6, 3], label: 'P2P WiFi' },
  // WebSocket — dash-dot pattern, system orange.
  WebSocket: { color: '#FF9500', dash: [10, 3, 2, 3], label: 'WebSocket' },
  // Cloud — medium dash plus small circles along the curve (see
  // drawConnectionLine). Not a real SDK type: we synthesize the edge from
  // each peer's isConnectedToDittoServer flag.
  Cloud: { color: '#AF52DE', dash: [8, 4], label: 'Cloud' }
}

// Peer node colours (Edge Studio: systemBlue local, systemGreen remote —
// its cloud pill is the remote green, which we mirror).
export const NODE_LOCAL_FILL = '#007AFF'
export const NODE_REMOTE_FILL = '#34C759'
export const NODE_TEXT_COLOR = '#FFFFFF'
export const NODE_STROKE_ALPHA = 0.8
