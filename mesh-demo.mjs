// Run the farm and watch the mesh: camera + feeder + dashboard as three real
// Ditto peers in one process, with the live presence view printing on the
// dashboard peer. Ctrl-C to stop (devices say goodbye via the runtime).
//
//   node mesh-demo.mjs
//
// Interim tool: `node app.js dashboard` will supersede this once the CLI
// entry exists — the view itself (src/presence.js) is what app.js will reuse.
import { Logger } from '@dittolive/ditto'
import { runCamera } from './src/roles/camera.js'
import { runFeeder } from './src/roles/feeder.js'
import { startDevice } from './src/runtime.js'
import { startPresenceView } from './src/presence.js'

// Keep the terminal readable: Ditto's Info-level tracing is noisy.
Logger.minimumLogLevel = 'Warning'

await runCamera({ deviceId: 'camera-pen1-01', pen: 'pen-1' })
await runFeeder({ deviceId: 'feeder-pen1-01', pen: 'pen-1' })

// The dashboard is a peer without a device doc (the runtime knows the role).
const dashboard = await startDevice({ deviceId: 'dashboard-01', role: 'dashboard', pen: 'pen-1' })
startPresenceView(dashboard)

console.log('\nfarm is running — mesh view below updates as presence changes\n')
