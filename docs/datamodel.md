# Data Model

Phase 0 deliverable. All collections are schemaless (DQL strict mode is off);
this document is the contract the role code is written against. Change shapes
here first, then in code.

Device types: **camera** and **feeder**. The **dashboard** is a role but not a
device — it observes everything and issues commands, but has no document of its
own beyond presence.

## Design principles

- **Shared state over messaging.** Devices don't talk to each other directly;
  they read and write documents, and Ditto syncs them. E.g. feeders learn the
  feed type from the batch document, not by asking a camera.
- **One writer per field where possible.** Each device updates its own device
  doc; cameras update batch biology fields; the dashboard writes commands.
  Minimizes merge surprises.
- **Honesty:** every ML-derived value carries `simulated: true`.

## Collections

### `devices` — registry + live state (one doc per device, long-lived)

Written by: the device itself (registration on startup, heartbeat, state changes).

```json
{
  "_id": "camera-pen1-01",
  "role": "camera",
  "pen": "pen-1",
  "online": true,
  "lastSeen": "2026-07-27T15:04:05Z",
  "reported": {
    "detectionActive": true,
    "model": "salmon-vision-sim-v1"
  }
}
```

```json
{
  "_id": "feeder-pen1-01",
  "role": "feeder",
  "pen": "pen-1",
  "online": true,
  "lastSeen": "2026-07-27T15:04:09Z",
  "reported": {
    "power": "on",
    "feedType": "pellet-4mm-standard",
    "hopperLevelPct": 82,
    "dispensing": false
  }
}
```

- `lastSeen` is updated by a heartbeat loop (every ~5s). The dashboard marks a
  device stale if `lastSeen` is older than ~3 heartbeats — this, plus the
  presence graph, is the device-health story.
- `reported` is the device's own account of its state. Control happens through
  `commands` (below), **not** by writing another device's doc.

### `batches` — salmon batches, the camera→feeder knowledge channel (one doc per batch)

Written by: humans/dashboard (setup fields), cameras (biology estimates).

```json
{
  "_id": "batch-2026-A",
  "pen": "pen-1",
  "species": "atlantic-salmon",
  "stockedAt": "2026-03-15",
  "count": 48000,
  "feedType": "pellet-4mm-standard",
  "estimates": {
    "avgWeightGrams": 950,
    "updatedBy": "camera-pen1-01",
    "updatedAt": "2026-07-27T15:00:00Z",
    "simulated": true
  }
}
```

- `feedType` is what feeders in that pen use. In the simulation, the camera's
  "ML" periodically revises `estimates.avgWeightGrams`; when it crosses a
  threshold it updates `feedType` (bigger fish → bigger pellet). Feeders react
  automatically — that's the sense → decide → react demo loop.

### `readings` — telemetry from any device (append-style, short-lived)

Written by: cameras (ML observations) and feeders (dispense events).

```json
{
  "_id": "camera-pen1-01:fishActivity:2026-07-27T15:04:05Z",
  "deviceId": "camera-pen1-01",
  "pen": "pen-1",
  "timestamp": "2026-07-27T15:04:05Z",
  "kind": "fishActivity",
  "value": 0.78,
  "simulated": true
}
```

Camera `kind`s:
- `fishActivity` — `value` 0..1 (how actively the fish are swimming/feeding)
- `feedingStatus` — `value` one of `"feeding" | "satiated" | "inactive"`;
  satiated = simulated pellet-waste detection (uneaten pellets sinking)

Feeder `kind`s:
- `dispense` — `value` = grams dispensed, plus `feedType` field
- `hopperLevel` — `value` = percent remaining

Notes:
- `_id` = `deviceId:kind:timestamp` — deterministic, collision-free per
  device even when one tick writes several kinds at the same timestamp
  (the camera writes `fishActivity` + `feedingStatus` together).
- Readings grow unboundedly; the POC just lets them accumulate. Eviction
  (`EVICT`) / TTL is a Phase 3 hardening item — noted here so we don't forget.

### `alerts` — events requiring human attention (long-lived until acknowledged)

Written by: cameras (detection), dashboard (acknowledgment).

```json
{
  "_id": "alert-camera-pen1-01:2026-07-27T15:10:00Z",
  "deviceId": "camera-pen1-01",
  "pen": "pen-1",
  "timestamp": "2026-07-27T15:10:00Z",
  "type": "seaLice",
  "severity": "warning",
  "detail": { "licePerFish": 0.6, "confidence": 0.91, "simulated": true },
  "acknowledged": false,
  "acknowledgedBy": null
}
```

- `severity`: `"info" | "warning" | "critical"` (sea lice thresholds mirror the
  real regulatory concept of counting lice per fish).
- Sea lice is the only alert `type` for now; the shape leaves room for more
  (`lowHopper`, `deviceOffline`, ...).
- Acknowledging a seaLice alert doubles as the human action in the sim: the
  camera sees `acknowledged: true` sync back and resets its lice level
  ("delousing treatment applied"), so the infestation cycle can repeat.

### `commands` — imperative control, any peer → any device (short-lived lifecycle)

Written by: the sender (creation), the target device (status updates).

```json
{
  "_id": "cmd-8f3a2c",
  "targetId": "feeder-pen1-01",
  "sourceId": "dashboard-01",
  "type": "setPower",
  "params": { "power": "off" },
  "status": "pending",
  "createdAt": "2026-07-27T15:12:00Z",
  "completedAt": null,
  "error": null
}
```

- Lifecycle: `pending` → `acked` (device saw it) → `completed` | `failed`.
  The visible state transitions make command flow demoable on the dashboard.
- Command types:
  - feeder: `setPower {power}`, `setFeedType {feedType}` (manual override),
    `dispenseNow {grams}`
  - camera: `setDetection {active}`
- We use imperative commands + `reported` state rather than a desired-state
  model — easier to demo (each command is a visible document with a lifecycle)
  and easier to reason about for a POC. The earlier `desired` field from the
  smoke test is dropped.

## Subscriptions per role

Subscriptions are what each peer syncs; observers are what it reacts to locally.

| Role | Subscribes to | Writes |
|---|---|---|
| camera | `commands` where `targetId = self`; `batches` where `pen = own pen`; `alerts` where `deviceId = self` (to see acknowledgments) | own `devices` doc, `readings`, `alerts`, `batches.estimates`/`feedType` |
| feeder | `commands` where `targetId = self`; `batches` where `pen = own pen`; `readings` where `pen = own pen AND kind IN ('fishActivity','feedingStatus')` | own `devices` doc, `readings` (dispense, hopper), command status updates |
| dashboard | all of `devices`, `readings`, `alerts`, `commands`, `batches` | `commands`, `alerts.acknowledged` |

Example DQL (feeder):

```sql
-- sync scope
SELECT * FROM commands WHERE targetId = :selfId
SELECT * FROM batches WHERE pen = :pen
SELECT * FROM readings WHERE pen = :pen AND kind = 'fishActivity'

-- feeder behavior: dispense when activity is high AND power is on,
-- using the feedType currently on the batch document
```

## Workflow diagram

Devices never talk to each other directly — every arrow passes through a
shared collection, and Ditto syncs those between peers.

```mermaid
flowchart LR
    subgraph CAM[Camera - device]
        c1[Simulated ML:<br>fish activity + feeding status]
        c3[Growth model: est. avg weight,<br>flip feed type at threshold]
        c2[Simulated ML:<br>sea lice detection]
        c4[Register + heartbeat<br>+ reported state]
    end

    subgraph STATE[Ditto shared state - collections]
        readings[(readings)]
        batches[(batches<br>feedType)]
        alerts[(alerts)]
        devices[(devices)]
        commands[(commands)]
    end

    subgraph FEED[Feeder - device]
        f1[Observe readings<br>for own pen]
        f2{Activity high<br>AND power on?}
        f3[Dispense feed using<br>batch feedType]
        f4[Apply commands on/off, dispenseNow;<br>heartbeat + reported state]
    end

    subgraph DASH[Dashboard - observer]
        db1[Live view: device grid,<br>telemetry, alerts, presence mesh]
        db3[Acknowledge alerts]
        db2[Send commands]
    end

    c1 -- write every few s --> readings
    c3 -- update estimates + feedType --> batches
    c2 -- sea lice alert --> alerts
    c4 -- register + heartbeat --> devices

    readings -- "sync: readings (own pen)" --> f1
    f1 --> f2
    f2 -- yes --> f3
    f2 -. no - keep observing .-> f1
    batches -- "sync: batch feedType" --> f3
    f3 -- dispense event --> readings
    commands -- "sync: commands (targetId = self)" --> f4
    f4 -- "status: acked, then completed" --> commands
    f4 -- heartbeat + reported state --> devices

    devices -- "live sync: ALL collections" --> db1
    db2 -- "create command (pending)" --> commands
    db3 -- "acknowledged: true" --> alerts

    classDef store fill:#EFEFFD,stroke:#635DFF
    class readings,batches,alerts,devices,commands store
```

## Simulated behavior summary (the demo loop)

1. Camera writes `fishActivity` readings every few seconds (random walk).
2. Activity high + status `feeding` → feeder (if `power: on`) dispenses using
   the batch's `feedType`, writes a `dispense` reading.
3. Camera occasionally "detects" sea lice → writes an `alert`.
4. Camera's growth model bumps `avgWeightGrams`; crossing 1kg flips the batch
   `feedType` to `pellet-6mm-standard` → feeders switch automatically.
5. Dashboard shows all of it live, plus the presence graph with connection
   types, and lets the user send `setPower` / `dispenseNow` / acknowledge alerts.
