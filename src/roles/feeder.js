import { isShuttingDown, startDevice } from '../runtime.js'

/**
 * Feeder role: dispenses feed in response to what the camera sees.
 *
 * Built in steps (all complete):
 *   1. skeleton  — start on the runtime; setPower / setFeedType / dispenseNow
 *   2. feedType  — follow the batch doc; manual override via command
 *   3. react     — observe pen readings; feeding + active + power on → dispense
 *   4. hopper    — level drains per dispense; low hopper refuses to dispense
 *
 * The feeder never talks to the camera: it reacts to `readings` and `batches`
 * documents that Ditto syncs over (see docs/datamodel.md).
 *
 * @param {object} options
 * @param {string} options.deviceId - e.g. 'feeder-pen1-01'
 * @param {string} options.pen - e.g. 'pen-1'
 */
export async function runFeeder({ deviceId, pen }) {
  // Everything the feeder knows about itself. The loops mutate this; the
  // `reported` fields on the device doc mirror it for the dashboard.
  const state = {
    power: 'on',
    feedType: DEFAULT_FEED_TYPE,
    hopperLevelPct: 100,
    lastDispenseAt: 0
  }

  const ditto = await startDevice({
    deviceId,
    role: 'feeder',
    pen,
    reported: {
      power: state.power,
      feedType: state.feedType,
      hopperLevelPct: state.hopperLevelPct,
      dispensing: false
    },
    commandHandlers: {
      setPower: async ({ power }) => {
        if (power !== 'on' && power !== 'off') {
          throw new Error(`invalid power value: ${power}`)
        }
        state.power = power
        await report(ditto, deviceId, 'power', power)
        console.log(`[${deviceId}] power ${power}`)
      },
      // Manual override: sticks until the batch's feedType next changes.
      setFeedType: async ({ feedType }) => {
        if (typeof feedType !== 'string' || feedType === '') {
          throw new Error('setFeedType needs a feedType string')
        }
        state.feedType = feedType
        await report(ditto, deviceId, 'feedType', feedType)
        console.log(`[${deviceId}] feed type manually set to ${feedType}`)
      },
      // Throws when power is off or the hopper is short — the runtime turns
      // that into a visible `failed` command status for the dashboard.
      dispenseNow: async ({ grams = DISPENSE_GRAMS }) => {
        if (typeof grams !== 'number' || !(grams > 0)) {
          throw new Error(`invalid grams: ${grams}`)
        }
        await dispense(ditto, deviceId, pen, state, grams, 'manual')
      }
    }
  })

  followBatchFeedType(ditto, deviceId, pen, state)
  watchFishReadings(ditto, deviceId, pen, state)

  console.log(`[${deviceId}] feeder running`)
  return ditto
}

const DEFAULT_FEED_TYPE = 'pellet-4mm-standard'

// Mirror one state field onto the device doc for the dashboard.
function report(ditto, deviceId, field, value) {
  return ditto.store.execute(
    `UPDATE devices SET reported.${field} = :value WHERE _id = :id`,
    { value, id: deviceId }
  )
}

// --- step 2: follow the batch feed type -------------------------------------
//
// The camera→feeder knowledge channel: cameras flip the batch's feedType when
// the fish grow; feeders pick it up from the synced batch doc — no messaging.
//
// The observer fires on ANY batch change, including the camera's estimate
// updates every 15s, so it remembers the last feedType it saw and acts only
// when that actually changes. This is also what lets a manual setFeedType
// override survive: estimate updates don't stomp it, the next real batch
// feedType change does.

function followBatchFeedType(ditto, deviceId, pen, state) {
  ditto.sync.registerSubscription(
    'SELECT * FROM batches WHERE pen = :pen',
    { pen }
  )

  let knownBatchFeedType = null
  ditto.store.registerObserver(
    'SELECT * FROM batches WHERE pen = :pen',
    result => {
      const batch = result.items[0]?.value
      if (!batch || batch.feedType === knownBatchFeedType) return
      knownBatchFeedType = batch.feedType

      if (state.feedType === batch.feedType) return
      state.feedType = batch.feedType
      report(ditto, deviceId, 'feedType', batch.feedType)
        .catch(err => console.error(`[${deviceId}] feedType report failed:`, err.message ?? err))
      console.log(`[${deviceId}] feed type → ${batch.feedType} (from batch ${batch._id})`)
    },
    { pen }
  )
}

// --- step 3: react to fish readings ------------------------------------------
//
// The decision rule from docs/datamodel.md: dispense when the camera says the
// fish are feeding AND activity is high AND our power is on. A cooldown keeps
// it to one dispense per ~4 camera ticks, and a staleness guard stops feeding
// on old data when the camera is paused or gone.

const ACTIVITY_THRESHOLD = 0.4
const READING_STALE_MS = 15000
const DISPENSE_COOLDOWN_MS = 12000

function watchFishReadings(ditto, deviceId, pen, state) {
  ditto.sync.registerSubscription(
    "SELECT * FROM readings WHERE pen = :pen AND kind IN ('fishActivity','feedingStatus')",
    { pen }
  )

  // Readings accumulate forever, so the observer only watches the newest few
  // and keeps the latest doc of each kind.
  const latest = { fishActivity: null, feedingStatus: null }
  ditto.store.registerObserver(
    "SELECT * FROM readings WHERE pen = :pen AND kind IN ('fishActivity','feedingStatus') ORDER BY timestamp DESC LIMIT 4",
    result => {
      for (const item of result.items) {
        const r = item.value
        if (!latest[r.kind] || r.timestamp > latest[r.kind].timestamp) {
          latest[r.kind] = r
        }
      }
      maybeAutoDispense(ditto, deviceId, pen, state, latest)
    },
    { pen }
  )
}

function maybeAutoDispense(ditto, deviceId, pen, state, latest) {
  const { fishActivity, feedingStatus } = latest
  if (isShuttingDown()) return
  if (!fishActivity || !feedingStatus) return
  if (state.power !== 'on') return
  if (Date.now() - Date.parse(fishActivity.timestamp) > READING_STALE_MS) return
  if (feedingStatus.value !== 'feeding') return
  if (fishActivity.value < ACTIVITY_THRESHOLD) return
  if (Date.now() - state.lastDispenseAt < DISPENSE_COOLDOWN_MS) return

  // Claim the cooldown before the async work so overlapping observer fires
  // can't trigger a second dispense.
  state.lastDispenseAt = Date.now()
  dispense(ditto, deviceId, pen, state, DISPENSE_GRAMS, 'auto')
    .catch(err => console.log(`[${deviceId}] auto-dispense skipped: ${err.message ?? err}`))
}

// --- step 4: dispensing + hopper ---------------------------------------------

const DISPENSE_GRAMS = 500
const HOPPER_CAPACITY_GRAMS = 25000
const DISPENSE_PULSE_MS = 2500 // how long reported.dispensing stays true

async function dispense(ditto, deviceId, pen, state, grams, trigger) {
  if (state.power !== 'on') throw new Error('power is off')

  const drainPct = (grams / HOPPER_CAPACITY_GRAMS) * 100
  if (state.hopperLevelPct < drainPct) {
    throw new Error(`hopper too low (${state.hopperLevelPct}%)`)
  }
  state.hopperLevelPct = round2(state.hopperLevelPct - drainPct)

  const timestamp = new Date().toISOString()
  await ditto.store.execute(
    'INSERT INTO readings DOCUMENTS (:dispenseReading), (:hopperReading)',
    {
      // Per docs/datamodel.md the dispense reading also carries the feedType.
      dispenseReading: { ...reading(deviceId, pen, timestamp, 'dispense', grams), feedType: state.feedType },
      hopperReading: reading(deviceId, pen, timestamp, 'hopperLevel', state.hopperLevelPct)
    }
  )
  await ditto.store.execute(
    'UPDATE devices SET reported.dispensing = true, reported.hopperLevelPct = :pct WHERE _id = :id',
    { pct: state.hopperLevelPct, id: deviceId }
  )
  // A short visible pulse for the dashboard, then back to idle.
  setTimeout(() => {
    report(ditto, deviceId, 'dispensing', false)
      .catch(() => { /* shutting down — nothing useful to do */ })
  }, DISPENSE_PULSE_MS)

  console.log(`[${deviceId}] dispensed ${grams} g of ${state.feedType} (${trigger}) — hopper ${state.hopperLevelPct}%`)
}

// Same reading shape as the camera's — docs/datamodel.md is the contract.
function reading(deviceId, pen, timestamp, kind, value) {
  return {
    _id: `${deviceId}:${kind}:${timestamp}`,
    deviceId,
    pen,
    timestamp,
    kind,
    value,
    simulated: true
  }
}

function round2(value) {
  return Math.round(value * 100) / 100
}
