import { Check, ChevronLeft, ChevronRight, CircleHelp, MapPin, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from '@/components/ui/drawer'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { RETAIL_HINT, short } from '@/lib/kinds'
import { useStore } from '@/lib/store'
import { type Card, type Mark, type Slot, STATUSES, type Status } from '@/lib/types'
import { cn } from '@/lib/utils'
import { uid, when } from '@/lib/util'

const LABEL: Record<Status, string> = { есть: 'Есть', нет: 'Нет', 'не определить': 'Не определить' }
const ICON: Record<Status, React.ReactNode> = {
  есть: <Check className="size-4" strokeWidth={3} />,
  нет: <X className="size-4" strokeWidth={3} />,
  'не определить': <CircleHelp className="size-4" />,
}
// Частые причины: для «Не определить» комментарий обязателен, для «Нет» помогает понять, что на месте
const CHIPS_UNKNOWN = ['Закрыто', 'Откроется позже', 'Не пустили', 'Нет вывески', 'Не нашли вход', 'Некого спросить']
const CHIPS_NO_ALL = ['Другая организация', 'Помещение пустует', 'Организация есть, но не этого вида']
const CHIPS_NO_PART = ['Не продают', 'Организация есть, но не этого вида']

export interface Mate {
  id: string
  name: string
  /** последние ответы соседней записи по видам */
  byKind: Record<string, Status | undefined>
}

interface Props {
  card: Card | null
  quarter?: number
  /** другие записи этого же дома: может оказаться, что это одна организация */
  mates: Mate[]
  /** адрес дома по карте: так он подписан в списке */
  house?: string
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

function CardBody({ card, mates, house, index, total, marks, position, onClose, onStep, onShowOnMap }: Props & { card: Card }) {
  const user = useStore((s) => s.user)
  const enqueue = useStore((s) => s.enqueue)
  const setDraft = useStore((s) => s.setDraft)
  const slots = card.slots
  const retail = slots.filter((s) => s.retail)
  const other = slots.filter((s) => !s.retail)
  const history = useMemo(() => {
    const ids = new Set(card.slots.map((r) => r.id))
    const byOp = new Map<string, Mark[]>()
    for (const m of marks) if (ids.has(m.id)) byOp.set(m.op, [...(byOp.get(m.op) || []), m])
    return [...byOp.values()].sort((a, b) => b[0].ts - a[0].ts)
  }, [marks, card])
  // Предзаполняем только своей последней отметкой: чужую волонтёр проверяет заново, не глядя на ответ
  const mine = history.find((h) => h[0].login === user?.login)
  const initial = useMemo(() => {
    const st: Record<string, Status | undefined> = {}
    for (const r of card.slots) st[r.id] = mine?.find((m) => m.id === r.id)?.status
    return { st, comment: mine?.[0].comment || '', fixName: mine?.[0].fixName || '', fixAddress: mine?.[0].fixAddress || '' }
  }, [card, mine])
  // Черновик хранится в телефоне: переживает «На карте», соседний объект, смахивание и перезагрузку страницы
  const [draft] = useState(() => useStore.getState().drafts[card.id])
  const [st, setSt] = useState(draft?.st ?? initial.st)
  const [comment, setComment] = useState(draft?.comment ?? initial.comment)
  const [fixName, setFixName] = useState(draft?.fixName ?? initial.fixName)
  const [fixAddress, setFixAddress] = useState(draft?.fixAddress ?? initial.fixAddress)
  const [showFix, setShowFix] = useState(Boolean((draft?.fixName ?? initial.fixName) || (draft?.fixAddress ?? initial.fixAddress)))
  const touch = useRef<{ x: number; y: number } | null>(null)
  const body = useRef<HTMLDivElement>(null)
  const fixRef = useRef<HTMLDivElement>(null)

  const dirty =
    slots.some((r) => st[r.id] !== initial.st[r.id]) || comment !== initial.comment || fixName !== initial.fixName || fixAddress !== initial.fixAddress
  const left = slots.filter((r) => !st[r.id]).length
  const anyUnknown = slots.some((r) => st[r.id] === 'не определить')
  const anyNo = slots.some((r) => st[r.id] === 'нет')
  const needComment = anyUnknown && !comment.trim()
  const canSave = left === 0 && !needComment && dirty
  useEffect(() => {
    setDraft(card.id, dirty ? { st, comment, fixName, fixAddress } : null)
  }, [dirty, st, comment, fixName, fixAddress, card.id, setDraft])
  const resetDraft = () => {
    setSt(initial.st)
    setComment(initial.comment)
    setFixName(initial.fixName)
    setFixAddress(initial.fixAddress)
  }
  const [showMates, setShowMates] = useState(false)
  const copyFrom = (m: Mate) => {
    setSt((p) => ({ ...p, ...Object.fromEntries(slots.filter((r) => m.byKind[r.kind]).map((r) => [r.id, m.byKind[r.kind]])) }))
    const tag = `Та же организация, что ${m.id}`
    setComment((p) => (p.includes(tag) ? p : p.trim() ? `${p.trim()}. ${tag}` : tag))
    setShowMates(false)
  }
  const fixedName = history.find((h) => h[0].fixName)?.[0].fixName
  const missing = slots.filter((r) => !st[r.id]).map((r) => short(r.kind))
  const allNo = slots.every((r) => st[r.id] === 'нет')
  const last = history[0]?.[0]

  const setAll = (s: Status) => setSt(Object.fromEntries(slots.map((r) => [r.id, s])))
  // Причина-кнопка работает как переключатель: второе нажатие убирает её из комментария
  const hasChip = (c: string) => comment.toLowerCase().includes(c.toLowerCase())
  const toggleChip = (c: string) =>
    setComment((p) => {
      if (hasChip(c)) {
        const re = new RegExp(`(^|,\\s*)${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i')
        return p.replace(re, '').replace(/^,\s*/, '').trim()
      }
      return p.trim() ? `${p.trim()}, ${c.toLowerCase()}` : c
    })

  // Кнопка сохранения не «мёртвая»: если ответов не хватает, прокручиваем к первой пустой строке и подсвечиваем её
  const showMissing = () => {
    const first = slots.find((r) => !st[r.id])
    const el = first ? body.current?.querySelector<HTMLElement>(`[data-slot-id="${CSS.escape(first.id)}"]`) : body.current?.querySelector<HTMLElement>('#comment')
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    el.classList.add('flash')
    setTimeout(() => el.classList.remove('flash'), 1200)
    if (!first) el.focus()
  }

  const save = (next: boolean) => {
    if (!canSave) {
      if (dirty || left > 0) showMissing()
      return
    }
    setDraft(card.id, null)
    enqueue({
      type: 'mark',
      op: uid(),
      ts: Date.now(),
      city: card.city,
      card: card.id,
      items: slots.map((r) => ({ id: r.id, status: st[r.id] as Status })),
      comment: comment.trim(),
      fixName: fixName.trim(),
      fixAddress: fixAddress.trim(),
      lat: position?.lat,
      lon: position?.lon,
    })
    const off = !navigator.onLine || ['offline', 'error'].includes(useStore.getState().syncState)
    toast.success(off ? 'Сохранено в телефоне, отправим при появлении сети' : 'Отметка сохранена')
    if (next) onStep(1, { onlyTodo: true })
    else onClose()
  }

  // Уйти с несохранённой карточки можно без вопросов: ответы остаются черновиком, в списке видна пометка
  const step = (dir: -1 | 1) => onStep(dir)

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

  // Тип подсказывает, что искать, но типы алкоголя и табака выдают, какие виды есть в списке: их показываем, только если других нет
  const plain = card.rows.filter((r) => r.kind !== 'Алкоголь' && r.kind !== 'Табак')
  const types = [...new Set((plain.length ? plain : card.rows).map((r) => r.type).filter(Boolean))].slice(0, 2).join(', ')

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
          onClick={onClose}
          aria-label="Закрыть"
        >
          <X className="size-5" />
        </Button>
      </div>

      <div ref={body} className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        {last && (
          <div className="mb-2 inline-flex items-center gap-1.5 rounded-md bg-neutral-100 px-2 py-1 text-xs text-neutral-700">
            <Check className="size-3.5" /> Отмечено: {last.label}, {when(last.ts)}
            {last.pending ? ', ждёт отправки' : ''}
          </div>
        )}
        {draft && dirty && (
          <div className="mb-2 flex items-center gap-2 rounded-md border border-neutral-900 px-2 py-1.5 text-sm">
            <span className="flex-1">Черновик: ответы ещё не сохранены</span>
            <button className="h-8 rounded px-2 underline" onClick={resetDraft}>
              Сбросить
            </button>
          </div>
        )}
        <DrawerTitle className="text-xl leading-tight font-semibold">{fixedName || card.name}</DrawerTitle>
        {fixedName && <div className="text-sm text-muted-foreground">в списке: {card.name}</div>}
        <DrawerDescription asChild>
          <div className="mt-1 text-[15px] text-neutral-700">
            {house && house !== card.address ? (
              <>
                {house}
                <span className="block text-sm text-muted-foreground">в списке: {card.address}</span>
              </>
            ) : (
              card.address
            )}
            {types && <span className="block text-sm text-muted-foreground">{types}</span>}
            {card.byPoint && <span className="mt-1 block text-sm text-muted-foreground">Ищите по точке на карте: объект может быть не в доме.</span>}
          </div>
        </DrawerDescription>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="outline" className="h-10" onClick={() => onShowOnMap(card)}>
            <MapPin /> На карте
          </Button>
          <Button variant={slots.every((r) => st[r.id] === 'нет') ? 'default' : 'outline'} className="h-10" onClick={() => setAll('нет')}>
            Нет на месте
          </Button>
          <Button variant={slots.every((r) => st[r.id] === 'не определить') ? 'default' : 'outline'} className="h-10" onClick={() => setAll('не определить')}>
            Не попасть внутрь
          </Button>
        </div>
        <p className="mt-2 text-xs leading-snug text-muted-foreground">
          Есть: работает, продают. Нет: нет на месте или не продают. Не определить: проверить нельзя, напишите почему.
        </p>

        {retail.length > 0 && (
          <div className="mt-5">
            <div className="text-[15px] font-semibold">Что здесь есть</div>
            <p className="mb-3 text-sm text-muted-foreground">Зайдите внутрь и ответьте по каждой строке.</p>
            <div className="space-y-4">
              {retail.map((r) => (
                <SlotRow key={r.id} slot={r} value={st[r.id]} onChange={(s) => setSt((p) => ({ ...p, [r.id]: s }))} title={short(r.kind)} hint={RETAIL_HINT[r.kind]} />
              ))}
            </div>
          </div>
        )}
        {other.length > 0 && (
          <div className="mt-5 space-y-4">
            {other.map((r) => (
              <SlotRow key={r.id} slot={r} value={st[r.id]} onChange={(s) => setSt((p) => ({ ...p, [r.id]: s }))} title={short(r.kind)} hint={r.type} />
            ))}
          </div>
        )}

        <div className="mt-5 space-y-2">
          <Label htmlFor="comment">
            Комментарий
            {anyUnknown ? <span className="font-normal text-muted-foreground"> (обязательно: почему не определить)</span> : <span className="font-normal text-muted-foreground"> (по желанию)</span>}
          </Label>
          <Textarea id="comment" value={comment} onChange={(e) => setComment(e.target.value)} rows={2} className="text-base" aria-invalid={needComment && left === 0} />
          {(anyUnknown || anyNo) && (
            <div className="flex flex-wrap gap-2">
              {[...(anyUnknown ? CHIPS_UNKNOWN : []), ...(anyNo ? (allNo ? CHIPS_NO_ALL : CHIPS_NO_PART) : [])].map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={hasChip(c)}
                  onClick={() => toggleChip(c)}
                  className={cn('h-9 rounded-full border px-3 text-sm', hasChip(c) ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300 active:bg-neutral-100')}
                >
                  {c}
                </button>
              ))}
            </div>
          )}
        </div>

        {showFix ? (
          <div ref={fixRef} className="mt-4 space-y-3 rounded-lg border p-3">
            <div className="space-y-1.5">
              <Label htmlFor="fixName">Название на месте</Label>
              <Input id="fixName" value={fixName} onChange={(e) => setFixName(e.target.value)} className="h-11 text-base" placeholder="как на вывеске" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fixAddress">Адрес или место на самом деле</Label>
              <Textarea id="fixAddress" value={fixAddress} onChange={(e) => setFixAddress(e.target.value)} rows={2} className="min-h-11 text-base" placeholder="например, соседний дом 12, вход со двора" />
            </div>
          </div>
        ) : (
          <Button
            variant="link"
            className="mt-2 h-9 px-0"
            onClick={() => {
              setShowFix(true)
              setTimeout(() => fixRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50)
            }}
          >
            Исправить название или адрес
          </Button>
        )}

        {mates.length > 0 && (
          <div className="mt-3">
            <Button variant="link" className="h-9 px-0" onClick={() => setShowMates((v) => !v)}>
              Это та же организация, что другая запись в доме?
            </Button>
            {showMates && (
              <div className="space-y-2">
                <p className="text-sm text-muted-foreground">Ответы скопируются из выбранной записи, если она уже отмечена, и в комментарии появится её номер.</p>
                {mates.map((m) => (
                  <button key={m.id} type="button" onClick={() => copyFrom(m)} className="flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm active:bg-neutral-100">
                    <span className="flex-1">
                      {m.name} <span className="text-muted-foreground">· {m.id}</span>
                    </span>
                    <span className="text-xs text-muted-foreground">{Object.values(m.byKind).some(Boolean) ? 'отмечена' : 'не отмечена'}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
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
                        const row = slots.find((r) => r.id === m.id)
                        return slots.length > 1 && row ? `${short(row.kind)}: ${m.status}` : m.status
                      })
                      .join(', ')}
                  </div>
                  {h[0].comment && <div className="text-neutral-700">«{h[0].comment}»</div>}
                  {(h[0].fixName || h[0].fixAddress) && <div className="text-neutral-700">Исправлено: {[h[0].fixName, h[0].fixAddress].filter(Boolean).join(', ')}</div>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2 border-t bg-background p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <Button variant="outline" className="h-12 text-base" aria-disabled={!canSave} onClick={() => save(false)}>
          Сохранить
        </Button>
        <Button className="h-12 text-base" aria-disabled={!canSave} onClick={() => save(true)}>
          Сохранить, дальше
        </Button>
        <p className="col-span-2 h-4 text-center text-xs leading-4 text-muted-foreground">
          {left > 0 ? (slots.length > 1 ? `Не отвечено: ${missing.join(', ')}` : 'Выберите ответ') : needComment ? 'Напишите, почему не удалось определить' : !dirty ? 'Ответы уже сохранены' : 'Изменения не сохранены'}
        </p>
      </div>
    </div>
  )
}

function SlotRow({ slot, value, onChange, title, hint }: { slot: Slot; value?: Status; onChange: (s: Status) => void; title: string; hint?: string }) {
  return (
    <div>
      <div className="mb-2 leading-tight">
        <span className="font-medium">{title}</span>
        {hint && <span className="text-sm text-muted-foreground"> · {hint}</span>}
      </div>
      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={title} data-slot-id={slot.id}>
        {STATUSES.map((s) => {
          const on = value === s
          return (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(s)}
              className={cn(
                'flex h-12 items-center justify-center gap-1.5 rounded-lg border px-1 text-[14px] leading-tight font-medium touch-manipulation',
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
  )
}
