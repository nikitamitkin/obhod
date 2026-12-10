import { Check, CircleHelp, Cloud, CloudOff, LogOut, Menu, RefreshCw, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { errorText } from '@/lib/api'
import { confirmAsk, tapGuard } from '@/lib/confirm'
import { useRoute } from '@/lib/route'
import { useStore } from '@/lib/store'
import type { CardState } from '@/lib/types'
import { cn } from '@/lib/utils'
import { plural } from '@/lib/util'

export function StatusIcon({ state, className }: { state: CardState | 'new'; className?: string }) {
  const base = 'flex size-7 shrink-0 items-center justify-center rounded-full border-2 text-[13px] font-semibold'
  switch (state) {
    case 'todo':
      return <span className={cn(base, 'border-neutral-900 bg-white', className)} aria-label="не проверено" />
    case 'partial':
      return <span className={cn(base, 'border-dashed border-neutral-900 bg-white', className)} aria-label="проверено частично" />
    case 'yes':
      return (
        <span className={cn(base, 'border-neutral-400 bg-neutral-400 text-white', className)} aria-label="есть">
          <Check className="size-4" strokeWidth={3} />
        </span>
      )
    case 'no':
      return (
        <span className={cn(base, 'border-neutral-400 bg-neutral-400 text-white', className)} aria-label="нет">
          <X className="size-4" strokeWidth={3} />
        </span>
      )
    case 'unknown':
      return <span className={cn(base, 'border-neutral-400 bg-neutral-200 text-neutral-800', className)} aria-label="не определить">?</span>
    case 'mixed':
      return <span className={cn(base, 'border-neutral-400 bg-neutral-400 text-white', className)} aria-label="частично есть">±</span>
    case 'new':
      return <span className={cn(base, 'rounded-md border-neutral-900 bg-white', className)} aria-label="добавлен на месте">+</span>
  }
}

export function SyncButton() {
  const queue = useStore((s) => s.queue.length + s.parked.reduce((a, p) => a + p.ops.length, 0))
  const state = useStore((s) => s.syncState)
  const sync = useStore((s) => s.sync)
  const offline = state === 'offline' || state === 'error'
  const onClick = async () => {
    await sync()
    const s = useStore.getState()
    if (s.syncState === 'idle') toast.success(s.queue.length ? `Отправлено, в очереди ещё ${s.queue.length}` : 'Всё отправлено', { id: 'sync' })
    else toast.error(errorText(null) + '. Отметки сохранены в телефоне', { id: 'sync', duration: 3000 })
  }
  return (
    <Button variant="ghost" className="h-10 min-w-10 gap-1.5 px-2.5 text-xs" onClick={onClick} aria-label={queue ? `Не отправлено: ${queue}` : 'Всё отправлено'}>
      {state === 'syncing' ? <RefreshCw className="size-5 animate-spin" /> : offline ? <CloudOff className="size-5" /> : <Cloud className="size-5" />}
      {queue > 0 && <span className="rounded-full bg-neutral-900 px-1.5 py-0.5 font-semibold text-white">{queue}</span>}
    </Button>
  )
}

export function AppMenu({ onHelp }: { onHelp: () => void }) {
  const user = useStore((s) => s.user)
  const queue = useStore((s) => s.queue.length)
  const bootstrap = useStore((s) => s.bootstrap)
  const logout = useStore((s) => s.logout)
  return (
    <DropdownMenu
      onOpenChange={(v) => {
        if (!v) tapGuard.until = Date.now() + 600
      }}
    >
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="size-10" aria-label="Меню">
          <Menu className="size-5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="font-normal">
          <div className="font-medium">{user?.label}</div>
          {user?.role === 'test' && <div className="text-xs text-muted-foreground">тестовый логин</div>}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="h-10" onSelect={onHelp}>
          <CircleHelp /> Как проверять
        </DropdownMenuItem>
        <DropdownMenuItem
          className="h-10"
          onSelect={() =>
            bootstrap().then(
              () => toast.success('Данные обновлены'),
              (e) => toast.error(errorText(e)),
            )
          }
        >
          <RefreshCw /> Обновить данные
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="h-10"
          onSelect={() => {
            const ask =
              queue > 0
                ? `${plural(queue, 'Не отправлена', 'Не отправлены', 'Не отправлено')} ${queue} ${plural(queue, 'отметка', 'отметки', 'отметок')}. Они останутся в телефоне и уйдут сами, когда появится сеть, даже если войдёт другой волонтёр. Выйти?`
                : 'Выйти из приложения?'
            confirmAsk(ask, 'Выйти').then((ok) => {
              if (!ok) return
              useRoute.getState().go({}, { replace: true })
              logout()
            })
          }}
        >
          <LogOut /> Выйти
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Сервер не принял часть отметок: волонтёр должен об этом узнать, а не думать, что всё записано. */
export function RejectedBanner() {
  const n = useStore((s) => s.rejectedCount)
  if (!n) return null
  return (
    <div className="flex items-center gap-2 border-b bg-neutral-900 px-3 py-2 text-sm text-white">
      <span className="flex-1">
        Не {plural(n, 'принята', 'приняты', 'принято')} {n} {plural(n, 'отметка', 'отметки', 'отметок')}: сохраните заново или напишите координатору
      </span>
      <button className="h-9 shrink-0 rounded border border-white/40 px-2" onClick={() => useStore.setState({ rejectedCount: 0 })}>
        Понятно
      </button>
    </div>
  )
}

/** Знаки карты: показываются в «Как проверять», чтобы не занимать кнопку на карте. */
export function Legend() {
  const row = (icon: React.ReactNode, text: string) => (
    <div className="flex items-center gap-2.5">
      <span className="flex w-8 shrink-0 justify-center">{icon}</span>
      <span>{text}</span>
    </div>
  )
  const dot = (cls: string, label = '') => (
    <span className={cn('pt', cls)} style={{ width: 24, height: 24, fontSize: 11 }}>
      {label}
    </span>
  )
  return (
    <div className="space-y-2">
      {row(dot('pt-todo'), 'ещё не проверен')}
      {row(dot('pt-partial'), 'ответили не на все строки')}
      {row(dot('pt-yes', '✓'), 'проверен, объект на месте')}
      {row(dot('pt-no', '✕'), 'проверен, объекта нет')}
      {row(dot('pt-unknown', '?'), 'есть «не определить»: вернуться позже')}
      {row(dot('pt-todo', '3'), 'дом, где несколько объектов')}
      {row(dot('pt-housepart', '3'), 'в доме проверено не всё')}
      {row(dot('pt-new', '+'), 'добавлен на месте')}
      {row(<span className="block h-4 w-6 border border-neutral-900 bg-white" />, 'в доме есть что проверить')}
      {row(<span className="block h-4 w-6 border border-neutral-500 bg-[#b5b5b5]" />, 'в доме всё проверено')}
      {row(<span className="block w-7 border-t-2 border-dashed border-neutral-700" />, 'граница квартала')}
      {row(<span className="block w-7 border-t-[3px] border-neutral-900" />, 'ваши кварталы')}
      {row(<span className="block size-3 rounded-full border-2 border-neutral-900 opacity-50" />, 'объект не из ваших кварталов')}
    </div>
  )
}
