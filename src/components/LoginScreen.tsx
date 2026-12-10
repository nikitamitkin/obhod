import { useState } from 'react'
import { deviceDesc } from '@/lib/device'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ApiError, call, errorText, hasServer } from '@/lib/api'
import { useStore } from '@/lib/store'
import type { User } from '@/lib/types'

export function LoginScreen({ expired }: { expired?: boolean }) {
  const current = useStore((s) => s.user)
  const login = useStore((s) => s.login)
  const loginOffline = useStore((s) => s.loginOffline)
  const [name, setName] = useState(expired && current ? current.login : '')
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      const r = await call<{ token: string; user: User }>({ action: 'login', login: name.trim(), pin: pin.trim(), devDesc: await deviceDesc() })
      await login(r.token, r.user, pin.trim())
    } catch (err) {
      // без сети: вход под логином, который уже входил на этом телефоне
      if (err instanceof ApiError && err.code === 'network') {
        const r = await loginOffline(name.trim(), pin.trim())
        if (r === 'ok') return
        setError(
          r === 'wrong'
            ? 'Нет сети, а PIN не совпадает.'
            : r === 'expired'
              ? 'Нет сети, а вход на этом телефоне устарел. Дождитесь сети.'
              : 'Нет сети. Без сети входят только логины, которые уже входили на этом телефоне.',
        )
      } else setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-dvh flex-col justify-center px-6 py-10">
      <div className="mx-auto w-full max-w-sm">
        <h1 className="text-2xl font-semibold tracking-tight">Живой обход</h1>
        {expired && <p className="mt-1 text-sm text-muted-foreground">Войдите снова. Неотправленные отметки сохранены.</p>}
        <form onSubmit={submit} className="mt-8 space-y-5">
          <div className="space-y-2">
            <Label htmlFor="login">Логин</Label>
            <Input id="login" value={name} onChange={(e) => setName(e.target.value)} inputMode="numeric" autoComplete="username" autoCapitalize="off" autoCorrect="off" className="h-12 text-base" required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="pin">PIN</Label>
            <Input id="pin" type="password" value={pin} onChange={(e) => setPin(e.target.value)} inputMode="numeric" autoComplete="current-password" className="h-12 text-base tracking-widest" required />
          </div>
          {error && <p className="text-sm font-medium text-neutral-900">{error}</p>}
          {!hasServer && <p className="text-sm text-muted-foreground">Сервер ещё не подключён, вход не сработает.</p>}
          <Button type="submit" className="h-12 w-full text-base" disabled={busy || !name || !pin}>
            {busy ? 'Входим…' : 'Войти'}
          </Button>
        </form>
      </div>
    </main>
  )
}
