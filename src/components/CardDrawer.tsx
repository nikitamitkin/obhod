import { Check, ChevronLeft, ChevronRight, CircleHelp, MapPin, X } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from '@/components/ui/drawer'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { short } from '@/lib/kinds'
import { useStore } from '@/lib/store'
import { type Card, type Mark, STATUSES, type Status } from '@/lib/types'
import { cn } from '@/lib/utils'
import { uid, when } from '@/lib/util'

const LABEL: Record<Status, string> = { есть: 'Есть', нет: 'Нет', 'не определить': 'Не определить' }
const ICON: Record<Status, React.ReactNode> = {
  есть: <Check className="size-4" strokeWidth={3} />,
  нет: <X className="size-4" strokeWidth={3} />,
  'не определить': <CircleHelp className="size-4" />,
}

interface Props {
  card: Card | null
  index: number
  total: number
  marks: Mark[]
  position: { lat: number; lon: number } | null
  onClose: () => void
  onStep: (dir: -1 | 1, opts?: { onlyTodo?: boolean }) => void
  onShowOnMap: (card: Card) => void
}

export function CardDrawer(props: Props) {
  const { card } = props
  return (
    <Drawer open={!!card} onOpenChange={(v) => !v && props.onClose()} repositionInputs={false}>
      <DrawerContent className="max-h-[94dvh]">{card && <CardBody key={card.id} {...props} card={card} />}</DrawerContent>
    </Drawer>
  )
}

function CardBody({ card, index, total, marks, position, onClose, onStep, onShowOnMap }: Props & { card: Card }) {
  const user = useStore((s) => s.user)
  const enqueue = useStore((s) => s.enqueue)
  const history = useMemo(() => {
    const ids = new Set(card.rows.map((r) => r.id))
    const byOp = new Map<string, Mark[]>()
    for (const m of marks) if (ids.has(m.id)) byOp.set(m.op, [...(byOp.get(m.op) || []), m])
    return [...byOp.values()].sort((a, b) => b[0].ts - a[0].ts)
  }, [marks, card])
  // Предзаполняем только своей последней отметкой: чужую волонтёр проверяет заново, не глядя на ответ
  const mine = history.find((h) => h[0].login === user?.login)
  const initial = useMemo(() => {
    const st: Record<string, Status | undefined> = {}
    for (const r of card.rows) st[r.id] = mine?.find((m) => m.id === r.id)?.status
    return { st, comment: mine?.[0].comment || '', fixName: mine?.[0].fixName || '', fixAddress: mine?.[0].fixAddress || '' }
  }, [card, mine])
  const [st, setSt] = useState(initial.st)
  const [comment, setComment] = useState(initial.comment)
  const [fixName, setFixName] = useState(initial.fixName)
  const [fixAddress, setFixAddress] = useState(initial.fixAddress)
  const [showFix, setShowFix] = useState(Boolean(initial.fixName || initial.fixAddress))
  const touch = useRef<{ x: number; y: number } | null>(null)

  const dirty =
    card.rows.some((r) => st[r.id] !== initial.st[r.id]) ||
    comment !== initial.comment ||
    fixName !== initial.fixName ||
    fixAddress !== initial.fixAddress
  const allSet = card.rows.every((r) => st[r.id])
  const needComment = card.rows.some((r) => st[r.id] === 'не определить') && !comment.trim()
  const canSave = allSet && !needComment && dirty

  const save = (next: boolean) => {
    enqueue({
      type: 'mark',
      op: uid(),
      ts: Date.now(),
      city: card.city,
      card: card.id,
      items: card.rows.map((r) => ({ id: r.id, status: st[r.id] as Status })),
      comment: comment.trim(),
      fixName: fixName.trim(),
      fixAddress: fixAddress.trim(),
      lat: position?.lat,
      lon: position?.lon,
    })
    toast.success(navigator.onLine ? 'Отметка сохранена' : 'Сохранено в телефоне, отправим при появлении сети')
    if (next) onStep(1, { onlyTodo: true })
    else onClose()
  }

  const step = (dir: -1 | 1) => {
    if (dirty && !confirm('Отметка не сохранена. Перейти без сохранения?')) return
    onStep(dir)
  }

  const onTouchStart = (e: React.TouchEvent) => {
    const t = e.target as HTMLElement
    if (t.closest('input,textarea,button')) return
    touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }
  }
  const onTouchEnd = (e: React.TouchEvent) => {
    const s = touch.current
    touch.current = null
    if (!s) return
    const dx = e.changedTouches[0].clientX - s.x
    const dy = e.changedTouches[0].clientY - s.y
    if (Math.abs(dx) > 70 && Math.abs(dy) < 50) step(dx < 0 ? 1 : -1)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <div className="flex items-center gap-1 px-2 pt-1">
        <Button variant="ghost" size="icon" className="size-11" onClick={() => step(-1)} disabled={index <= 0} aria-label="Предыдущий">
          <ChevronLeft className="size-5" />
        </Button>
        <div className="flex-1 text-center text-xs text-muted-foreground">
          {card.id} · {index + 1} из {total}
        </div>
        <Button variant="ghost" size="icon" className="size-11" onClick={() => step(1)} disabled={index >= total - 1} aria-label="Следующий">
          <ChevronRight className="size-5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="size-11"
          onClick={() => {
            if (dirty && !confirm('Отметка не сохранена. Закрыть?')) return
            onClose()
          }}
          aria-label="Закрыть"
        >
          <X className="size-5" />
        </Button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <DrawerTitle className="text-xl leading-tight font-semibold">{card.name}</DrawerTitle>
        <DrawerDescription asChild>
          <div className="mt-1 text-[15px] text-neutral-700">
            {card.address}
            {card.byPoint && <span className="mt-1 block text-sm text-muted-foreground">Ищите по точке на карте: объект может быть не в доме.</span>}
          </div>
        </DrawerDescription>
        <Button variant="outline" className="mt-3 h-10" onClick={() => onShowOnMap(card)}>
          <MapPin /> На карте
        </Button>

        <div className="mt-5 space-y-4">
          {card.rows.map((r) => (
            <div key={r.id}>
              <div className="mb-2">
                <span className="font-medium">{short(r.kind)}</span>
                <span className="text-sm text-muted-foreground"> · {r.type}</span>
              </div>
              <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={short(r.kind)}>
                {STATUSES.map((s) => {
                  const on = st[r.id] === s
                  return (
                    <button
                      key={s}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      onClick={() => setSt((p) => ({ ...p, [r.id]: s }))}
                      className={cn(
                        'flex h-12 items-center justify-center gap-1.5 rounded-lg border px-1 text-[14px] leading-tight font-medium transition-colors',
                        on ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300 bg-white active:bg-neutral-100',
                      )}
                    >
                      {on && ICON[s]}
                      <span className={s === 'не определить' ? 'text-[13px]' : ''}>{LABEL[s]}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          ))}
        </div>

        <div className="mt-5 space-y-2">
          <Label htmlFor="comment">
            Комментарий
            {card.rows.some((r) => st[r.id] === 'не определить') ? <span className="font-normal text-muted-foreground"> (обязательно: почему не определить)</span> : <span className="font-normal text-muted-foreground"> (по желанию)</span>}
          </Label>
          <Textarea id="comment" value={comment} onChange={(e) => setComment(e.target.value)} rows={2} className="text-base" aria-invalid={needComment && allSet} />
        </div>

        {showFix ? (
          <div className="mt-4 space-y-3 rounded-lg border p-3">
            <div className="space-y-1.5">
              <Label htmlFor="fixName">Название на месте</Label>
              <Input id="fixName" value={fixName} onChange={(e) => setFixName(e.target.value)} className="h-11 text-base" placeholder="как на вывеске" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fixAddress">Адрес или место на самом деле</Label>
              <Input id="fixAddress" value={fixAddress} onChange={(e) => setFixAddress(e.target.value)} className="h-11 text-base" placeholder="например, соседний дом 12" />
            </div>
          </div>
        ) : (
          <Button variant="link" className="mt-2 h-9 px-0" onClick={() => setShowFix(true)}>
            Исправить название или адрес
          </Button>
        )}

        {history.length > 0 && (
          <div className="mt-6">
            <div className="mb-2 text-sm font-semibold">История отметок</div>
            <ul className="space-y-2">
              {history.map((h) => (
                <li key={h[0].op} className="rounded-lg bg-neutral-100 px-3 py-2 text-sm">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{h[0].label}</span>
                    <span className="text-muted-foreground">{when(h[0].ts)}</span>
                    {h[0].pending && <span className="ml-auto rounded bg-white px-1.5 text-xs">ждёт отправки</span>}
                  </div>
                  <div>
                    {h
                      .map((m) => {
                        const row = card.rows.find((r) => r.id === m.id)
                        return card.rows.length > 1 && row ? `${short(row.kind)}: ${m.status}` : m.status
                      })
                      .join(', ')}
                  </div>
                  {h[0].comment && <div className="text-neutral-700">«{h[0].comment}»</div>}
                  {(h[0].fixName || h[0].fixAddress) && (
                    <div className="text-neutral-700">Исправлено: {[h[0].fixName, h[0].fixAddress].filter(Boolean).join(', ')}</div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 border-t bg-background p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <Button variant="outline" className="h-12 text-base" disabled={!canSave} onClick={() => save(false)}>
          Сохранить
        </Button>
        <Button className="h-12 text-base" disabled={!canSave} onClick={() => save(true)}>
          Сохранить, дальше
        </Button>
        {!allSet && <p className="col-span-2 text-center text-xs text-muted-foreground">{card.rows.length > 1 ? 'Ответьте по каждому виду' : 'Выберите ответ'}</p>}
        {allSet && needComment && <p className="col-span-2 text-center text-xs text-muted-foreground">Напишите, почему не удалось определить</p>}
      </div>
    </div>
  )
}
