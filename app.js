// Salmon Farm POC — the entry point. One machine, one role:
//
//   node app.js camera      [--id camera-pen1-01] [--pen pen-1]
//   node app.js feeder      [--id feeder-pen1-01] [--pen pen-1]
//   node app.js dashboard   [--id dashboard-01]   [--pen pen-1]
//
// All behavior lives in the modules; this file only parses the command line
// and starts the requested role. Ctrl-C stops it (the runtime marks the
// device offline and closes cleanly). For everything in one window instead,
// see mesh-demo.mjs.
import { parseArgs } from 'node:util'
import { Logger } from '@dittolive/ditto'
import { runCamera } from './src/roles/camera.js'
import { runFeeder } from './src/roles/feeder.js'
import { startDevice } from './src/runtime.js'
import { startPresenceView } from './src/presence.js'
import { startBridge } from './src/bridge.js'

const ROLES = {
  camera: { defaultId: 'camera-pen1-01', start: runCamera },
  feeder: { defaultId: 'feeder-pen1-01', start: runFeeder },
  dashboard: {
    defaultId: 'dashboard-01',
    // The dashboard peer: terminal mesh view + the web bridge (SSE down,
    // commands up, serves web/dist).
    start: async ({ deviceId, pen }) => {
      const ditto = await startDevice({ deviceId, role: 'dashboard', pen })
      startPresenceView(ditto)
      startBridge(ditto, { deviceId })
      return ditto
    }
  }
}

function usage(problem) {
  if (problem) console.error(`app.js: ${problem}\n`)
  console.error('usage: node app.js <camera|feeder|dashboard> [--id <deviceId>] [--pen <pen>]')
  process.exit(1)
}

let role, values
try {
  ({ positionals: [role], values } = parseArgs({
    allowPositionals: true,
    options: {
      id: { type: 'string' },
      pen: { type: 'string', default: 'pen-1' }
    }
  }))
} catch (err) {
  usage(err.message)
}

const roleDef = ROLES[role]
if (!roleDef) usage(role ? `unknown role: ${role}` : 'missing role')

// Keep the terminal readable: Ditto's Info-level tracing is noisy.
Logger.minimumLogLevel = 'Warning'

const deviceId = values.id ?? roleDef.defaultId
await roleDef.start({ deviceId, pen: values.pen })
console.log(`[app] ${role} up as ${deviceId} on ${values.pen} — Ctrl-C to stop`)
