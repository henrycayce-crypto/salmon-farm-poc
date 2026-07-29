import { isShuttingDown, startDevice } from '../runtime.js'

/**
 * Camera role: watches the fish with simulated ML.
 *
 * Built in steps (all four complete):
 *   1. skeleton   — start on the runtime, handle setDetection
 *   2. activity   — fishActivity + feedingStatus readings loop
 *   3. growth     — seed batch, estimate weight, flip feedType
 *   4. sea lice   — lice level drifts up, warning/critical alerts;
 *                   dashboard acknowledgment = delousing treatment
 *
 * @param {object} options
 * @param {string} options.deviceId - e.g. 'camera-pen1-01'
 * @param {string} options.pen - e.g. 'pen-1'
 */
export async function runCamera({ deviceId, pen }) {
  // Live switch for every simulated-ML loop; toggled by the dashboard
  // via setDetection commands.
  let detectionActive = true

  const ditto = await startDevice({
    deviceId,
    role: 'camera',
    pen,
    reported: { detectionActive, model: 'salmon-vision-sim-v1' },
    commandHandlers: {
      setDetection: async ({ active }) => {
        detectionActive = Boolean(active)
        await ditto.store.execute(
          'UPDATE devices SET reported.detectionActive = :active WHERE _id = :id',
          { active: detectionActive, id: deviceId }
        )
        console.log(`[${deviceId}] detection ${detectionActive ? 'resumed' : 'paused'}`)
      }
    }
  })

  // Sync scope beyond commands (the runtime subscribes to those): the pen's
  // batch doc — the write target for growth estimates — and this camera's
  // own alerts. Writing alerts needs no subscription; seeing the dashboard's
  // acknowledgments come back does (step 4 treats an ack as delousing done).
  ditto.sync.registerSubscription(
    'SELECT * FROM batches WHERE pen = :pen',
    { pen }
  )
  ditto.sync.registerSubscription(
    'SELECT * FROM alerts WHERE deviceId = :selfId',
    { selfId: deviceId }
  )

  await seedBatch(ditto, deviceId, pen)

  // One fish model shared by both loops: the activity loop updates it every
  // tick, the growth loop reads it (feeding fish grow faster).
  const fish = { activity: 0.5, satiation: 0.2, satiated: false, status: 'inactive' }

  startActivityLoop(ditto, deviceId, pen, () => detectionActive, fish)
  startGrowthLoop(ditto, deviceId, pen, () => detectionActive, fish)
  startLiceWatch(ditto, deviceId, pen, () => detectionActive)

  console.log(`[${deviceId}] camera running`)
  return ditto
}

// --- step 2: activity loop -------------------------------------------------
//
// The "ML" is a tiny fish model with two numbers that persist across ticks:
//   activity  0..1 — how energetically the fish swim; a clamped random walk,
//               so consecutive readings look like a real signal, not noise.
//   satiation 0..1 — how full they are; rises while they feed, decays while
//               they don't. This is what makes feedingStatus coherent over
//               time instead of a fresh dice roll every tick.
//
// feedingStatus falls out of the two:
//   inactive  — activity is low (fish are resting, nothing to feed)
//   satiated  — the satiation meter is full (simulated pellet-waste
//               detection: uneaten pellets mean stop feeding)
//   feeding   — otherwise
//
// The satiated flag has hysteresis (on at 0.8, off at 0.4) so the status
// doesn't flicker at the threshold — it produces clean multi-minute cycles:
// feed → satiated → feeder pauses → hunger returns → feed again.

const READING_INTERVAL_MS = 3000
const WALK_STEP = 0.16 // max activity change per tick (± half of this)

function startActivityLoop(ditto, deviceId, pen, isDetectionActive, fish) {
  return setInterval(async () => {
    // Paused by the dashboard: the fish model freezes, nothing is written.
    if (isShuttingDown() || !isDetectionActive()) return

    fish.activity = clamp(fish.activity + (Math.random() - 0.5) * WALK_STEP, 0.05, 0.95)

    if (fish.satiation >= 0.8) fish.satiated = true
    else if (fish.satiation <= 0.4) fish.satiated = false

    fish.status =
      fish.activity < 0.3 ? 'inactive'
      : fish.satiated ? 'satiated'
      : 'feeding'

    fish.satiation = clamp(fish.satiation + (fish.status === 'feeding' ? 0.04 : -0.02), 0, 1)

    const timestamp = new Date().toISOString()
    try {
      // Both readings in one store call.
      await ditto.store.execute(
        'INSERT INTO readings DOCUMENTS (:activityReading), (:statusReading)',
        {
          activityReading: reading(deviceId, pen, timestamp, 'fishActivity', round2(fish.activity)),
          statusReading: reading(deviceId, pen, timestamp, 'feedingStatus', fish.status)
        }
      )
      console.log(`[${deviceId}] activity ${round2(fish.activity)} — ${fish.status}`)
    } catch (err) {
      // Same policy as the runtime heartbeat: a missed reading is not fatal.
      console.error(`[${deviceId}] readings write failed:`, err.message ?? err)
    }
  }, READING_INTERVAL_MS)
}

// --- step 3: growth model --------------------------------------------------
//
// The camera's "ML" also estimates average fish weight. Every growth tick it
// nudges the batch's estimates.avgWeightGrams upward — faster while the fish
// are feeding — and when the estimate crosses the pellet threshold it flips
// the batch's feedType. Feeders subscribe to the batch doc, so they switch
// pellets automatically: that's the camera→feeder knowledge channel from
// docs/datamodel.md.
//
// Real salmon take weeks to gain 50 g; this model does it in minutes so the
// flip is demoable. The weight lives on the batch doc (not in this process),
// so it survives restarts and is shared by every camera in the pen.

const GROWTH_INTERVAL_MS = 15000
const BASE_GROWTH_GRAMS = 1 // fish grow slowly even off-feed
const FEEDING_GROWTH_GRAMS = 4 // extra while status is 'feeding'
const FEED_SWITCH_GRAMS = 1000 // 1 kg: small pellets → large pellets
const SMALL_PELLET = 'pellet-4mm-standard'
const LARGE_PELLET = 'pellet-6mm-standard'
const SEED_WEIGHT_GRAMS = 950

async function seedBatch(ditto, deviceId, pen) {
  // DO NOTHING: if the batch already exists — previous run, another camera,
  // or synced in from the mesh — the existing doc and its grown weight win.
  await ditto.store.execute(
    'INSERT INTO batches DOCUMENTS (:batch) ON ID CONFLICT DO NOTHING',
    {
      batch: {
        _id: 'batch-2026-A',
        pen,
        species: 'atlantic-salmon',
        stockedAt: '2026-03-15',
        count: 48000,
        feedType: SMALL_PELLET,
        estimates: {
          avgWeightGrams: SEED_WEIGHT_GRAMS,
          updatedBy: deviceId,
          updatedAt: new Date().toISOString(),
          simulated: true
        }
      }
    }
  )
}

function startGrowthLoop(ditto, deviceId, pen, isDetectionActive, fish) {
  return setInterval(async () => {
    // Same freeze rule as the activity loop: no detection, no estimates.
    if (isShuttingDown() || !isDetectionActive()) return

    try {
      const result = await ditto.store.execute(
        'SELECT * FROM batches WHERE pen = :pen',
        { pen }
      )
      const batch = result.items[0]?.value
      if (!batch) return

      const gain = BASE_GROWTH_GRAMS + (fish.status === 'feeding' ? FEEDING_GROWTH_GRAMS : 0)
      const avgWeightGrams = Math.round((batch.estimates?.avgWeightGrams ?? SEED_WEIGHT_GRAMS) + gain)

      const estimates = {
        avgWeightGrams,
        updatedBy: deviceId,
        updatedAt: new Date().toISOString(),
        simulated: true
      }

      // Flip the pellet size exactly once, on the way up — never back down,
      // and never stomping a feedType someone changed by hand.
      if (avgWeightGrams >= FEED_SWITCH_GRAMS && batch.feedType === SMALL_PELLET) {
        await ditto.store.execute(
          'UPDATE batches SET estimates = :estimates, feedType = :feedType WHERE _id = :id',
          { estimates, feedType: LARGE_PELLET, id: batch._id }
        )
        console.log(`[${deviceId}] ${batch._id}: est. ${avgWeightGrams} g — switching feed to ${LARGE_PELLET}`)
      } else {
        await ditto.store.execute(
          'UPDATE batches SET estimates = :estimates WHERE _id = :id',
          { estimates, id: batch._id }
        )
        console.log(`[${deviceId}] ${batch._id}: est. avg weight ${avgWeightGrams} g`)
      }
    } catch (err) {
      // Same policy as the other loops: a missed tick is not fatal.
      console.error(`[${deviceId}] growth update failed:`, err.message ?? err)
    }
  }, GROWTH_INTERVAL_MS)
}

// --- step 4: sea lice ------------------------------------------------------
//
// Sea lice infestations build gradually; regulators count adult female lice
// per fish and force treatment around 0.5. The model mirrors that:
// licePerFish drifts upward with noise; crossing 0.5 raises a 'warning'
// alert, crossing 1.0 a 'critical' one. While an unacknowledged alert of
// equal-or-higher severity is sitting there, nothing new is raised — one
// nag per tier, not one per tick.
//
// Acknowledging an alert on the dashboard is the sim's human action
// ("crew deloused the pen"): the acknowledgment syncs back here, an observer
// spots it, and the lice level resets so the cycle can start over.

const LICE_CHECK_INTERVAL_MS = 15000
const LICE_WARNING = 0.5
const LICE_CRITICAL = 1.0
const LICE_BASELINE = 0.05
const SEVERITY_RANK = { warning: 1, critical: 2 }

function startLiceWatch(ditto, deviceId, pen, isDetectionActive) {
  let licePerFish = LICE_BASELINE

  // The delousing side: fires whenever an acknowledged alert of ours changes
  // or arrives. The observer always reports every matching doc, so a Set
  // remembers which acks were already handled; the baseline guard ignores
  // stale acks synced in from before this run.
  const handledAcks = new Set()
  ditto.store.registerObserver(
    "SELECT * FROM alerts WHERE deviceId = :selfId AND type = 'seaLice' AND acknowledged = true",
    result => {
      for (const item of result.items) {
        const alert = item.value
        if (handledAcks.has(alert._id)) continue
        handledAcks.add(alert._id)
        if (licePerFish < LICE_WARNING) continue
        licePerFish = LICE_BASELINE
        console.log(`[${deviceId}] alert acknowledged by ${alert.acknowledgedBy ?? 'unknown'} — delousing treatment applied`)
      }
    },
    { selfId: deviceId }
  )

  return setInterval(async () => {
    // Same freeze rule as the other loops.
    if (isShuttingDown() || !isDetectionActive()) return

    // Upward drift with noise: reaches the warning line in a few minutes.
    licePerFish = clamp(licePerFish + Math.random() * 0.08 - 0.01, 0, 1.5)

    const severity =
      licePerFish >= LICE_CRITICAL ? 'critical'
      : licePerFish >= LICE_WARNING ? 'warning'
      : null
    if (!severity) return

    try {
      const unacked = await ditto.store.execute(
        "SELECT * FROM alerts WHERE deviceId = :selfId AND type = 'seaLice' AND acknowledged = false",
        { selfId: deviceId }
      )
      const alreadyRaised = unacked.items.some(
        item => SEVERITY_RANK[item.value.severity] >= SEVERITY_RANK[severity]
      )
      if (alreadyRaised) return

      const timestamp = new Date().toISOString()
      await ditto.store.execute('INSERT INTO alerts DOCUMENTS (:alert)', {
        alert: {
          _id: `alert-${deviceId}:${timestamp}`,
          deviceId,
          pen,
          timestamp,
          type: 'seaLice',
          severity,
          detail: {
            licePerFish: round2(licePerFish),
            confidence: round2(0.8 + Math.random() * 0.19),
            simulated: true
          },
          acknowledged: false,
          acknowledgedBy: null
        }
      })
      console.log(`[${deviceId}] ${severity.toUpperCase()} sea lice alert — ${round2(licePerFish)} lice/fish`)
    } catch (err) {
      // Same policy as the other loops: a missed check is not fatal.
      console.error(`[${deviceId}] lice check failed:`, err.message ?? err)
    }
  }, LICE_CHECK_INTERVAL_MS)
}

// Shape from docs/datamodel.md. `kind` is part of the _id because one tick
// writes two readings with the same timestamp.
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

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value))
}

function round2(value) {
  return Math.round(value * 100) / 100
}
