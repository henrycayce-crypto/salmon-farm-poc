import { useState } from 'react'
import { useFarmStream, useNow } from './useFarmStream.js'
import Header from './Header.jsx'
import DeviceGrid from './DeviceGrid.jsx'
import AlertsPanel from './AlertsPanel.jsx'
import MeshMap from './MeshMap.jsx'
import TelemetryChart from './TelemetryChart.jsx'

// Two screens, one piece of state — no router needed at this scale. The
// upgrade path to linkable screens is a hash switch, then a router, if the
// app ever grows past a demo.
const SCREENS = ['Dashboard', 'Mesh Map']

export default function App() {
  const farm = useFarmStream()
  const now = useNow()
  const [screen, setScreen] = useState('Dashboard')

  return (
    <div className="min-h-screen bg-background font-sans text-foreground-normal">
      <Header
        connected={farm.connected}
        presence={farm.presence}
        alerts={farm.alerts}
        screens={SCREENS}
        screen={screen}
        onScreenChange={setScreen}
      />
      <main className="mx-auto max-w-[90rem] p-4 sm:p-6">
        {/* key remounts the wrapper on switch so the enter animation replays;
            animate-in utilities come from tailwindcss-animate (via Anvil). */}
        <div key={screen} className="animate-in fade-in slide-in-from-bottom-2 duration-300">
          {screen === 'Mesh Map'
            ? <MeshMap presence={farm.presence} now={now} />
            : <DashboardScreen farm={farm} now={now} />}
        </div>
      </main>
    </div>
  )
}

function DashboardScreen({ farm, now }) {
  return (
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      <div className="flex min-w-0 flex-col gap-4">
        <TelemetryChart readings={farm.readings} now={now} />
        <DeviceGrid devices={farm.devices} commands={farm.commands} now={now} />
      </div>
      <aside>
        <AlertsPanel alerts={farm.alerts} now={now} />
      </aside>
    </div>
  )
}
