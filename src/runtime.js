import { connectDitto } from './ditto.js'

/**
 * Shared device runtime. Every role (camera, feeder, dashboard) starts here.
 *
 * Steps:
 *   1. connect    — open Ditto with a per-device persistence directory
 *   2. register   — upsert this device's doc into `devices`
 *   3. heartbeat  — update `lastSeen` every few seconds
 *   4. commands   — apply commands where targetId = self
 *   5. shutdown   — mark offline + close cleanly on Ctrl-C / SIGTERM
 *
 * @param {object} device
 * @param {string} device.deviceId - e.g. 'camera-pen1-01'
 * @param {string} device.role - 'camera' | 'feeder' | 'dashboard'
 * @param {string} device.pen - e.g. 'pen-1'
 * @param {object} [device.reported] - the role's initial reported state,
 *   e.g. a feeder's { power: 'on', feedType: ..., hopperLevelPct: 100 }
 * @param {Object<string, (params: object, cmd: object) => Promise<void>>} [device.commandHandlers]
 *   - one async function per command type this device accepts, keyed by type
 *   (e.g. { setPower: async ({ power }) => ... }). A command of a type with
 *   no handler is marked failed.
 * @returns {Promise<import('@dittolive/ditto').Ditto>}
 */
export async function startDevice({ deviceId, role, pen, reported = {}, commandHandlers = {} }) {
  if (!deviceId || !role || !pen) {
    throw new Error('startDevice requires deviceId, role, and pen')
  }

  // Only the dashboard (the boat) talks to the Ditto cloud — cameras and
  // feeders are mesh-only, like edge devices with no internet on a real
  // farm. Their data still reaches the Big Peer through the dashboard's
  // store. Exception: a NEW device must authenticate once over the cloud
  // to get its certificate — run it with DITTO_BOOTSTRAP=1 that first time.
  const cloudSync = role === 'dashboard' || process.env.DITTO_BOOTSTRAP === '1'

  // Each device gets its own local database directory so several devices can
  // run from the same folder (three terminals on one Mac = three real peers).
  const ditto = await connectDitto({
    persistenceDirectory: `./ditto-data/${deviceId}`,
    cloudSync
  })

  console.log(`[${deviceId}] connected — role: ${role}, pen: ${pen}${cloudSync ? '' : ' (mesh-only, no cloud)'}`)

  // Announce identity to the mesh. Presence peers are otherwise only telling
  // by peer key — deviceName defaults to the hostname, which is identical for
  // every peer on one machine. Metadata reaches the other peers within
  // seconds and is what the presence viewer names its nodes with. Every role
  // announces, including the dashboard (it is a peer even without a device doc).
  await ditto.presence.setPeerMetadata({ deviceId, role, pen })

  // The dashboard is an observer, not a device — it registers nothing and
  // shows up only in the presence graph (see docs/datamodel.md).
  let heartbeatHandle = null
  if (role !== 'dashboard') {
    await register(ditto, { deviceId, role, pen, reported })
    console.log(`[${deviceId}] registered in devices collection`)

    heartbeatHandle = startHeartbeat(ditto, deviceId)

    startCommandHandling(ditto, deviceId, commandHandlers)
  }

  trackForShutdown({ deviceId, role, ditto, heartbeatHandle })

  return ditto
}

// --- shutdown ------------------------------------------------------------
// One handler for the whole process (tests run several devices in one), so
// devices don't race each other to process.exit.

const activeDevices = new Set()
let shutdownHooksInstalled = false
let shuttingDown = false

// Role loops (camera readings, feeder reactions, ...) check this so they go
// quiet the moment shutdown starts, instead of squeezing in one last tick
// between 'marked offline' and process exit.
export function isShuttingDown() {
  return shuttingDown
}

function trackForShutdown(entry) {
  activeDevices.add(entry)
  if (!shutdownHooksInstalled) {
    shutdownHooksInstalled = true
    for (const signal of ['SIGINT', 'SIGTERM']) {
      process.once(signal, () => shutdownAll(signal))
    }
  }
}

async function shutdownAll(signal) {
  shuttingDown = true
  console.log(`\n[runtime] ${signal} — shutting down ${activeDevices.size} device(s)`)

  for (const { deviceId, role, ditto, heartbeatHandle } of activeDevices) {
    if (heartbeatHandle) clearInterval(heartbeatHandle)
    if (role !== 'dashboard') {
      try {
        // The goodbye: dashboards show "deliberately stopped", not "stale".
        await ditto.store.execute(
          'UPDATE devices SET online = false, lastSeen = :ts WHERE _id = :id',
          { ts: new Date().toISOString(), id: deviceId }
        )
        console.log(`[${deviceId}] marked offline`)
      } catch (err) {
        console.error(`[${deviceId}] could not mark offline:`, err.message ?? err)
      }
    }
  }

  // Give the goodbye writes a moment to sync to peers before closing.
  await new Promise(resolve => setTimeout(resolve, 1000))

  for (const { ditto } of activeDevices) {
    try {
      await ditto.close()
    } catch {
      // Already closing — nothing useful to do on the way out.
    }
  }

  process.exit(0)
}

// Sync commands addressed to this device and walk each one through the
// lifecycle from docs/datamodel.md: pending → acked → completed | failed.
function startCommandHandling(ditto, deviceId, handlers) {
  // Sync scope: only commands targeting this device reach its local store.
  ditto.sync.registerSubscription(
    'SELECT * FROM commands WHERE targetId = :selfId',
    { selfId: deviceId }
  )

  // The observer fires on every result change, including changes caused by
  // our own status writes — this guard stops a command running twice.
  const inFlight = new Set()

  ditto.store.registerObserver(
    "SELECT * FROM commands WHERE targetId = :selfId AND status = 'pending'",
    result => {
      for (const item of result.items) {
        const cmd = item.value
        if (inFlight.has(cmd._id)) continue
        inFlight.add(cmd._id)
        applyCommand(ditto, deviceId, handlers, cmd)
          .catch(err => console.error(`[${deviceId}] command ${cmd._id}:`, err.message ?? err))
          .finally(() => inFlight.delete(cmd._id))
      }
    },
    { selfId: deviceId }
  )
}

async function applyCommand(ditto, deviceId, handlers, cmd) {
  const setStatus = (fields, args = {}) =>
    ditto.store.execute(
      `UPDATE commands SET ${fields} WHERE _id = :id`,
      { id: cmd._id, ts: new Date().toISOString(), ...args }
    )

  // Ack first: the sender sees "the device heard me" even if execution
  // takes a while (or fails).
  await setStatus("status = 'acked'")

  const handler = handlers[cmd.type]
  if (!handler) {
    await setStatus("status = 'failed', completedAt = :ts, error = :err", {
      err: `unknown command type: ${cmd.type}`
    })
    console.error(`[${deviceId}] rejected command ${cmd._id}: unknown type ${cmd.type}`)
    return
  }

  try {
    await handler(cmd.params ?? {}, cmd)
    await setStatus("status = 'completed', completedAt = :ts")
    console.log(`[${deviceId}] completed command ${cmd.type} (${cmd._id})`)
  } catch (err) {
    await setStatus("status = 'failed', completedAt = :ts, error = :err", {
      err: String(err.message ?? err)
    })
    console.error(`[${deviceId}] failed command ${cmd.type} (${cmd._id}):`, err.message ?? err)
  }
}

const HEARTBEAT_MS = 5000

// Refresh only the liveness fields — never `reported`, which the role may
// have changed since registration. A device is considered stale when its
// lastSeen is older than ~3 beats.
function startHeartbeat(ditto, deviceId) {
  return setInterval(async () => {
    try {
      await ditto.store.execute(
        'UPDATE devices SET lastSeen = :ts, online = true WHERE _id = :id',
        { ts: new Date().toISOString(), id: deviceId }
      )
    } catch (err) {
      // A missed beat is not fatal — the device doc just goes stale until
      // the next successful one.
      console.error(`[${deviceId}] heartbeat failed:`, err.message ?? err)
    }
  }, HEARTBEAT_MS)
}

// Upsert this device's registry doc. Registration and every later heartbeat
// write the same doc — ON ID CONFLICT DO UPDATE makes that one operation.
async function register(ditto, { deviceId, role, pen, reported }) {
  const device = {
    _id: deviceId,
    role,
    pen,
    online: true,
    lastSeen: new Date().toISOString(),
    reported
  }
  await ditto.store.execute(
    'INSERT INTO devices DOCUMENTS (:device) ON ID CONFLICT DO UPDATE',
    { device }
  )
}
