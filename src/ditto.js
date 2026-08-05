import { fileURLToPath } from 'node:url'
import { init, Ditto, DittoConfig, Authenticator } from '@dittolive/ditto'

// Load .env from the project root; real environment variables take precedence.
try {
  process.loadEnvFile(fileURLToPath(new URL('../.env', import.meta.url)))
} catch {
  // No .env file — rely on the environment itself.
}

const required = ['DITTO_DATABASE_ID', 'DITTO_SERVER_URL', 'DITTO_PLAYGROUND_TOKEN']
const missing = required.filter(name => !process.env[name])
if (missing.length > 0) {
  throw new Error(`Missing config: ${missing.join(', ')}. Copy .env.example to .env and fill it in.`)
}

/**
 * Open the Ditto database, authenticate, and start sync.
 *
 * @param {object} [options]
 * @param {string} [options.persistenceDirectory] - Separate local database
 *   directory, needed when several peers run from the same folder.
 * @param {boolean} [options.cloudSync=true] - When false, the cloud WebSocket
 *   is stripped from the transport config: this peer syncs P2P only and
 *   never talks to the Big Peer. Requires a certificate from an earlier
 *   cloud-connected run (auth happens over that WebSocket).
 * @returns {Promise<Ditto>}
 */
export async function connectDitto({ persistenceDirectory, cloudSync = true } = {}) {
  await init()

  const config = new DittoConfig(
    process.env.DITTO_DATABASE_ID,
    { mode: 'server', url: process.env.DITTO_SERVER_URL },
    persistenceDirectory
  )

  const ditto = await Ditto.open(config)

  // sync.start() throws in server mode if no expiration handler is set.
  await ditto.auth.setExpirationHandler(async (ditto, secondsRemaining) => {
    console.log('Token expiring in:', secondsRemaining)
    const result = await ditto.auth.login(process.env.DITTO_PLAYGROUND_TOKEN, Authenticator.DEVELOPMENT_PROVIDER)
    if (result.error) {
      console.error('Auth error:', result.error)
    }
  })

  // Disable DQL strict mode so that collection definitions are not required in DQL queries
  await ditto.store.execute('ALTER SYSTEM SET DQL_STRICT_MODE = false')

  // P2P transports (LAN, BLE, AWDL) are on by default, but the offline demo
  // depends on them — enable explicitly so that can't silently regress.
  ditto.updateTransportConfig(cfg => {
    cfg.setAvailablePeerToPeerEnabled(true)
    if (!cloudSync) {
      // Edge devices have no internet on a real farm: remove the Big Peer
      // WebSocket (server mode auto-adds it) so this peer is mesh-only.
      cfg.connect.websocketURLs = []
    }
  })

  ditto.sync.start()

  return ditto
}
