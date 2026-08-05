import { useEffect, useRef, useState } from 'react'
import Badge from './anvil/Badge.tsx'
import Logo from './anvil/Logo.tsx'

// Header: title + the at-a-glance badges. Cloud state comes from the local
// peer's isConnectedToDittoServer flag (the SDK's only cloud signal — there is
// no Big Peer node in the graph), which is the offline-demo proof point.
export default function Header({ connected, presence, alerts, screens, screen, onScreenChange }) {
  const localPeer = presence.peers.find(p => p.isLocal)
  const cloud = localPeer?.connectedToCloud === true
  const unacked = alerts.filter(a => !a.acknowledged).length

  // The salmon leaps out of the pill when a switch starts and lands as the
  // pill arrives at the other tab. Triggered by watching the screen prop
  // change; keyed by timestamp so a rapid double-switch restarts the jump.
  const [jump, setJump] = useState(null)
  const prevScreen = useRef(screen)
  useEffect(() => {
    if (prevScreen.current !== screen) {
      setJump({ dir: screen === screens[1] ? 'right' : 'left', key: Date.now() })
      prevScreen.current = screen
    }
  }, [screen, screens])

  return (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-border-normal px-4 py-4 sm:px-6">
      {/* Logo + title double as the "home" button: click returns to the
          Dashboard screen (no-op when already there). */}
      <button
        type="button"
        onClick={() => onScreenChange(screens[0])}
        aria-label="Return to Dashboard"
        className="flex cursor-pointer items-center gap-3 rounded-lg border-none bg-transparent p-0 text-left transition-opacity hover:opacity-75"
      >
        <Logo className="h-7 w-auto shrink-0" aria-label="Ditto" />
        <div>
          <h1 className="font-aeonik text-xl font-medium uppercase tracking-wider">Salmon Farm</h1>
          <span className="block text-sm text-foreground-subtle">peer-to-peer device mesh · simulated devices</span>
        </div>
      </button>
      <nav className="translate-y-4 rounded-lg border border-border-normal p-1" aria-label="Screens">
        {/* Segmented control, salmon-powered: no sliding pill. On switch the
            old pill fades out as the salmon leaps from it; when the salmon
            lands on the other tab (500ms), the new pill blooms outward from
            the landing point (clip-path circle, keyframes in styles.css). */}
        <div className="relative grid grid-cols-2">
          {jump ? (
            <>
              <span
                aria-hidden="true"
                className="pill-exit absolute inset-y-0 left-0 z-10 w-1/2 rounded-md bg-background-inverse"
                style={{ transform: jump.dir === 'right' ? 'translateX(0)' : 'translateX(100%)' }}
              />
              <span
                key={jump.key}
                aria-hidden="true"
                onAnimationEnd={() => setJump(null)}
                className="pill-enter absolute inset-y-0 left-0 z-10 w-1/2 rounded-md bg-background-inverse"
                style={{ transform: jump.dir === 'right' ? 'translateX(100%)' : 'translateX(0)' }}
              />
            </>
          ) : (
            <span
              aria-hidden="true"
              className="absolute inset-y-0 left-0 z-10 w-1/2 rounded-md bg-background-inverse"
              style={{ transform: screen === screens[1] ? 'translateX(100%)' : 'translateX(0)' }}
            />
          )}
          {/* The leaping salmon: an invisible carrier spans the same
              half-width as the pill and crosses to the other tab in 500ms;
              the fish inside arcs up and dives, fading nose-to-tail as it
              drops into the landing spot. */}
          {jump && (
            <span
              key={`fish-${jump.key}`}
              aria-hidden="true"
              className={`pointer-events-none absolute inset-y-0 left-0 z-0 w-1/2 ${
                jump.dir === 'right' ? 'fish-ride-right' : 'fish-ride-left'
              }`}
            >
              {/* Art note: this fish is drawn nose-DOWN (tail at top), so the
                  keyframes carry a -90° offset to level it, and the dive-in
                  fade sweeps bottom-to-top of the image (nose first). */}
              <img
                src="/solid-black-fish.svg"
                alt=""
                className={`absolute left-1/2 top-1/2 h-7 w-auto ${
                  jump.dir === 'right' ? 'fish-leap-right' : 'fish-leap-left'
                }`}
              />
            </span>
          )}
          {screens.map(name => (
            <button
              key={name}
              type="button"
              aria-current={screen === name ? 'page' : undefined}
              onClick={() => onScreenChange(name)}
              className={`relative z-20 rounded-md px-3 py-1 font-aeonik text-sm font-medium uppercase tracking-wider transition-colors duration-200 ${
                screen === name
                  ? 'text-foreground-on-inverse'
                  : 'text-foreground-normal hover:bg-background-surface-hovered'
              }`}
              // The incoming label turns white only when the pill blooms
              // under it (fish lands at 500ms); the outgoing one dims at once.
              style={{ transitionDelay: screen === name ? '500ms' : '0ms' }}
            >
              {name}
            </button>
          ))}
        </div>
      </nav>
      <div className="flex flex-wrap gap-2">
        <Badge size="sm" colorScheme={connected ? 'green' : 'yellow'}>
          Bridge: {connected ? 'live' : 'reconnecting…'}
        </Badge>
        <Badge size="sm" colorScheme={cloud ? 'green' : 'yellow'}>
          Cloud: {cloud ? 'connected' : 'offline'}
        </Badge>
        <Badge size="sm" colorScheme="neutral">Mesh peers: {presence.peers.length}</Badge>
        <Badge size="sm" colorScheme={unacked > 0 ? 'red' : 'neutral'}>Open alerts: {unacked}</Badge>
      </div>
    </header>
  )
}
