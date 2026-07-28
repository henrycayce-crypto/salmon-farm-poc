# Salmon Farm POC — Project Context

Handoff document for Claude Code sessions. Last updated: 2026-07-27.

## Goal

A proof-of-concept for a salmon farm where **every device monitors and controls every other device peer-to-peer**, built on Ditto's sync SDK (`@dittolive/ditto`, v5.0.2, plain JavaScript / Node.js, ESM). Devices are **simulated** for now — the POC proves the coordination model (sense → command → react → sync); real hardware I/O swaps in later without touching the sync layer.

## Current state

- `src/ditto.js` — **working, proven** connection code as a reusable module: `connectDitto({ persistenceDirectory? })` opens the database, sets the auth expiration handler, disables DQL strict mode, starts sync, returns the `Ditto` instance. Do not rewrite this logic; build on it. The optional `persistenceDirectory` exists so several peers can run from the same folder (`DittoConfig(id, connect, persistenceDirectory?)`).
- `src/roles/` — empty; role modules (`camera.js`, `feeder.js`, `dashboard.js`) go here.
- `smoke-test.mjs` — connectivity + data-plane smoke test on top of `connectDitto()` (verified working 2026-07-27 after restructure). `index.js` was deleted as redundant with it.
- `ditto-doc-checking/` — artifacts from earlier sessions verifying Ditto's docs (we've caught doc errors before; treat docs with mild skepticism and prefer checking `node_modules/@dittolive/ditto/types/ditto.d.ts`).
- The multi-role app (`app.js`) is **planned but not yet built**.

## Connection details (Ditto portal, playground)

- Credentials live in `.env` (gitignored; template in `.env.example`), loaded by `src/ditto.js` via `process.loadEnvFile()` (Node 26, no dotenv dependency): `DITTO_DATABASE_ID`, `DITTO_SERVER_URL` (`connect: { mode: 'server', url }`), `DITTO_PLAYGROUND_TOKEN` (dev provider, used in the `setExpirationHandler` login callback). `sync.start()` throws in server mode if no expiration handler is set.

## Verified technical facts (SDK v5.0.2 types + docs, checked 2026-07-27)

- `DittoConfig.connect` modes: `'server'` (Big Peer over WebSocket — what we use) and `'smallPeersOnly'` (pure P2P, optional `privateKey` shared secret, no cloud). Both cloud and P2P transports can run simultaneously.
- Node.js desktop P2P transports: **LAN (mDNS + multicast)** — the workhorse; **Bluetooth LE** (macOS/Windows/Linux); **AWDL** (Mac-to-Mac only). **Wi-Fi Aware is NOT supported on Node.**
- P2P transports are on by default without a custom transport config, but make it explicit: `ditto.updateTransportConfig(cfg => cfg.setAvailablePeerToPeerEnabled(true))`.
- `ditto.presence` exposes the peer graph including **connection type per peer** (LAN vs WebSocket vs BLE) — this is the demo proof that sync is direct, not cloud-relayed.
- Membership = same database ID + auth. No pairing step; peers discover each other automatically.
- Each device must be online **once** to authenticate in server mode; after that it holds a certificate and syncs P2P offline.
- Browser SDK is in-memory only; Node persists to disk. We target Node.

## Agreed plan (2026-07-27: scope raised to market-ready — great backend, flawless web front end)

**Architecture decision:** Node.js device agents form the P2P mesh; the dashboard agent serves a local web UI (HTTP + WebSocket/SSE bridge from Ditto store observers). The browser never syncs directly — Ditto's browser SDK is WebSocket-only and in-memory, which would break the P2P story.

- **Phase 0 — Foundations**: restructure into `src/` (`ditto.js` connection module, `roles/`) ✅; credentials in `.env` ✅; data model defined in `docs/DATA-MODEL.md` ✅ (pending Henry's review) — collections `devices`, `batches` (feed type per salmon batch; camera→feeder knowledge channel), `readings` (camera ML telemetry + feeder dispense events), `alerts` (sea lice etc., acknowledgeable), `commands` (imperative, with pending→acked→completed lifecycle; replaces the earlier `desired`-state idea). Subscriptions per role documented there.
- **Phase 1 — Backend core**: shared device runtime (register, heartbeat, shutdown, P2P transports explicit); `camera` role (simulated readings loop); `feeder` role (reacts to readings + commands, reports status); presence module (peer graph + connection types). Milestone: 3 terminals on one Mac, full sense → command → react → sync loop.
- **Phase 2 — Front end**: dashboard agent serves web UI; device grid, live telemetry chart, command buttons, mesh view; polish (offline indicator, responsive, clean design).
- **Phase 3 — Hardening**: replace playground token with production auth or `smallPeersOnly` + key; error handling/reconnection/logging; integration tests; simple packaging.
- **Then**: spread to PC + laptop (Henry runs these), verify LAN peers on dashboard, rehearse offline demo — unplug router WAN (internet dies, LAN stays, sync continues). Killing the router entirely leaves only BLE/AWDL; demo line is "internet dies, farm keeps running."

## Conventions

- Plain JavaScript, ES modules (`"type": "module"`), no TypeScript, no framework.
- DQL strict mode is disabled (`ALTER SYSTEM SET DQL_STRICT_MODE = false`) so collections need no schema definitions.
- Keep the POC honest: it's a simulation of devices, and we say so.
