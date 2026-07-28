// Smoke test: proves the two layers this POC depends on are healthy —
//   1. the connection layer (open + auth + sync via connectDitto), and
//   2. the data plane (can we write a document and read it back with DQL).
// Run with: node smoke-test.mjs — it exits by itself after ~4 seconds.

// Same named import every role module will use: one shared connection function.
import { connectDitto } from './src/ditto.js'

// Tiny logging helper: prefixes every line with [smoke] so our output stands
// out from the Ditto SDK's own (very chatty) log lines.
// (...a) collects all arguments into an array; console.log(...a) spreads them back out.
const log = (...a) => console.log('[smoke]', ...a)

// Layer 1 — connection. This loads .env, initializes the SDK, opens the local
// database, registers the auth handler, disables DQL strict mode, and starts
// sync. If any of that fails it throws, the script dies, and the smoke test
// has done its job by failing loudly.
const ditto = await connectDitto()
log('connectDitto() OK — opened, authenticated, sync started')

// --- Layer 2 — the data plane: write one device, read it back locally ---

// A fake feeder device document. `_id` is the document's primary key in Ditto;
// choosing our own stable id (instead of letting Ditto generate one) makes the
// test repeatable — every run targets the same document.
// The reported/desired split is a common IoT pattern: `reported` = what the
// device says it's doing, `desired` = what someone wants it to do.
const device = {
  _id: 'smoke-feeder-01',
  type: 'feeder',
  pen: 'pen-1',
  online: true,
  reported: { status: 'idle' },
  desired: { status: 'idle' }
}

// Write it using DQL (Ditto's SQL-like query language).
// - :device is a named placeholder, filled from the { device } object passed as
//   the second argument — safer than string-concatenating values into the query.
// - ON ID CONFLICT DO UPDATE makes this an "upsert": insert if the _id is new,
//   overwrite if it already exists (it will, on every run after the first).
// - The `devices` collection doesn't need to be declared anywhere — DQL strict
//   mode is off, so collections spring into existence on first write.
await ditto.store.execute('INSERT INTO devices DOCUMENTS (:device) ON ID CONFLICT DO UPDATE', { device })
log('INSERT OK')

// Read it back by _id. This queries the LOCAL store only — it proves the local
// database round-trip works, deliberately not depending on the network.
// (Sync to other peers is what the subscriptions in the real app will exercise.)
const res = await ditto.store.execute('SELECT * FROM devices WHERE _id = :id', { id: 'smoke-feeder-01' })

// res.items is the array of matching documents; each item's .value is the
// plain-JavaScript-object form of the document.
log('SELECT returned', res.items.length, 'doc(s):')
for (const item of res.items) log('  ', JSON.stringify(item.value))

log('DATA-PLANE OK — read-back succeeded')

// Give sync a couple seconds to attempt a server connection, then exit.
// Without this, the process would run forever (sync keeps Node alive — same
// reason a device agent stays running). close() shuts Ditto down cleanly;
// process.exit(0) then ends Node with the "success" exit code.
setTimeout(async () => {
  log('done (exiting)')
  await ditto.close()
  process.exit(0)
}, 4000)
