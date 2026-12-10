import { useEffect } from 'react'
import { Toaster } from '@/components/ui/sonner'
import { CitiesScreen } from '@/components/CitiesScreen'
import { CityScreen } from '@/components/CityScreen'
import { ConfirmHost } from '@/components/ConfirmHost'
import { LoginScreen } from '@/components/LoginScreen'
import { useRoute } from '@/lib/route'
import { useStore } from '@/lib/store'

function useSyncLoop(active: boolean) {
  useEffect(() => {
    if (!active) return
    const { objects, bootstrap, sync } = useStore.getState()
    if (objects.length === 0) bootstrap().catch(() => {})
    else void sync()
    const tick = () => document.visibilityState === 'visible' && void useStore.getState().sync()
    const timer = setInterval(tick, 30000)
    window.addEventListener('online', tick)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      window.removeEventListener('online', tick)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [active])
}

export default function App() {
  const token = useStore((s) => s.token)
  const expired = useStore((s) => s.authExpired)
  const city = useRoute((s) => s.city)
  useSyncLoop(Boolean(token) && !expired)
  return (
    <>
      {!token || expired ? <LoginScreen expired={expired} /> : city ? <CityScreen key={city} code={city} /> : <CitiesScreen />}
      <Toaster position="top-center" offset={{ top: 64 }} mobileOffset={{ top: 64 }} duration={2000} />
      <ConfirmHost />
    </>
  )
}
