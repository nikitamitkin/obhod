import { Crosshair, LocateFixed, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from '@/components/ui/drawer'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { CITY_CODES, KINDS, short } from '@/lib/kinds'
import { cn } from '@/lib/utils'
import { confirmAsk } from '@/lib/confirm'
import { useStore } from '@/lib/store'
import type { Added, Obj } from '@/lib/types'
import { shortId, uid, when } from '@/lib/util'

export interface AddDraft {
  /** адрес дома под точкой по карте OSM (не то, что вписал волонтёр) */
  near?: string
  /** точка вне выбранных кварталов */
  warn?: string
  /** правим уже добавленный объект */
  edit?: Added
  lat?: number
  lon?: number
  address?: string
  kind?: string
  objType?: string
  name?: string
  comment?: string
}

interface Props {
  draft: AddDraft | null
  city: string
  objects: Obj[]
  onClose: () => void
  onPick: (draft: AddDraft) => void
  onLocate: (draft: AddDraft) => void
}

export function AddDrawer(props: Props) {
  return (
    <Drawer open={!!props.draft} onOpenChange={(v) => !v && props.onClose()} repositionInputs={false}>
      <DrawerContent className="max-h-[94dvh]">{props.draft && <AddBody {...props} draft={props.draft} />}</DrawerContent>
    </Drawer>
  )
}

function AddBody({ draft, city, objects, onClose, onPick, onLocate }: Props & { draft: AddDraft }) {
  const user = useStore((s) => s.user)
  const enqueue = useStore((s) => s.enqueue)
  const e = draft.edit
  const readOnly = Boolean(e && e.login !== user?.login && user?.role !== 'admin')
  const [kinds, setKinds] = useState<string[]>(() => (draft.kind ?? e?.kind ?? '').split(',').map((k) => k.trim()).filter((k) => KINDS.includes(k)))
  const kind = KINDS.filter((k) => kinds.includes(k)).join(', ')
  const [objType, setObjType] = useState(draft.objType ?? e?.type ?? '')
  const [name, setName] = useState(draft.name ?? e?.name ?? '')
  const [address, setAddress] = useState(draft.address ?? e?.address ?? '')
  const [comment, setComment] = useState(draft.comment ?? e?.comment ?? '')
  const lat = draft.lat ?? e?.lat
  const lon = draft.lon ?? e?.lon
  const types = useMemo(() => [...new Set(objects.filter((o) => kinds.includes(o.kind)).map((o) => o.type))].sort(), [objects, kinds])
  const current = (): AddDraft => ({ edit: e, lat, lon, address, kind, objType, name, comment, near: draft.near, warn: draft.warn })
  const canSave = !readOnly && kind && name.trim() && lat != null && lon != null

  const save = () => {
    enqueue({
      type: 'add',
      op: uid(),
      ts: Date.now(),
      id: e?.id || `${CITY_CODES[city]}-N-${shortId()}`,
      city,
      kind,
      objType: objType.trim(),
      name: name.trim(),
      address: address.trim(),
      lat: lat as number,
      lon: lon as number,
      comment: comment.trim(),
    })
    toast.success(e ? 'Изменения сохранены' : 'Объект добавлен')
    onClose()
  }

  const remove = () => {
    if (!e) return
    confirmAsk(`Удалить «${e.name}»?`, 'Удалить').then((ok) => {
      if (!ok) return
      enqueue({ type: 'remove', op: uid(), ts: Date.now(), id: e.id, city })
      toast.success('Объект удалён')
      onClose()
    })
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pt-3 pb-4">
        <div className="relative pr-10">
          <button type="button" onClick={onClose} aria-label="Закрыть" className="absolute -top-1 -right-2 flex size-10 items-center justify-center rounded-md active:bg-neutral-100">
            <X className="size-5" />
          </button>
          <DrawerTitle className="text-xl font-semibold">{e ? (readOnly ? 'Добавлен на месте' : 'Добавленный объект') : 'Новый объект'}</DrawerTitle>
          <DrawerDescription className="mt-1 text-sm">
            {e ? `${e.label}, ${when(e.ts)}${e.pending ? ', ждёт отправки' : ''}` : 'Объект нужного вида, которого нет в списке. Без фотографий.'}
          </DrawerDescription>
        </div>

        <div className="space-y-2">
          <Label>Место</Label>
          <div className="text-sm">
            {lat != null ? draft.near ? `Точка у дома ${draft.near}` : 'Точка на карте, рядом нет дома с адресом' : <span className="text-muted-foreground">Точка не указана</span>}
          </div>
          {draft.warn && <div className="rounded-md border border-neutral-900 px-2 py-1.5 text-sm font-medium">{draft.warn}</div>}
          {readOnly && e && <div className="text-sm text-muted-foreground">Изменить или удалить объект может только {e.label} или координатор.</div>}
          {!readOnly && (
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" className="h-11" onClick={() => onPick(current())}>
                <Crosshair /> На карте
              </Button>
              <Button variant="outline" className="h-11" onClick={() => onLocate(current())}>
                <LocateFixed /> Где я
              </Button>
            </div>
          )}
        </div>

        <div className="space-y-2">
          <Label>
            Вид объекта <span className="font-normal text-muted-foreground">(можно несколько: магазин с алкоголем и табаком)</span>
          </Label>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Вид объекта">
            {KINDS.map((k) => {
              const on = kinds.includes(k)
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={on}
                  disabled={readOnly}
                  style={readOnly && !on ? { opacity: 0.4 } : undefined}
                  onClick={() => setKinds((p) => (on ? p.filter((x) => x !== k) : [...p, k]))}
                  className={cn('h-11 rounded-lg border px-2 text-[14px] font-medium', on ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300 bg-white active:bg-neutral-100')}
                >
                  {short(k)}
                </button>
              )
            })}
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="otype">
            Тип <span className="font-normal text-muted-foreground">(по желанию)</span>
          </Label>
          <Input id="otype" list="types" value={objType} disabled={readOnly} onChange={(ev) => setObjType(ev.target.value)} className="h-12 text-base" placeholder="например, кафе или аптека" />
          <datalist id="types">
            {types.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </div>

        <div className="space-y-2">
          <Label htmlFor="oname">Название</Label>
          <Input id="oname" value={name} disabled={readOnly} onChange={(ev) => setName(ev.target.value)} className="h-12 text-base" placeholder="как на вывеске" />
        </div>

        <div className="space-y-2">
          <Label htmlFor="oaddr">Адрес</Label>
          <Input id="oaddr" value={address} disabled={readOnly} onChange={(ev) => setAddress(ev.target.value)} className="h-12 text-base" placeholder="улица, дом" />
        </div>

        <div className="space-y-2">
          <Label htmlFor="ocomm">
            Комментарий <span className="font-normal text-muted-foreground">(по желанию)</span>
          </Label>
          <Textarea id="ocomm" value={comment} disabled={readOnly} onChange={(ev) => setComment(ev.target.value)} rows={2} className="text-base" placeholder="вход со двора, 2-й этаж" />
        </div>

        {e && !readOnly && (
          <Button variant="ghost" className="h-11 text-neutral-700" onClick={remove}>
            <Trash2 /> Удалить объект
          </Button>
        )}
      </div>
      <div className="border-t bg-background p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {readOnly ? (
          <Button variant="outline" className="h-12 w-full text-base" onClick={onClose}>
            Закрыть
          </Button>
        ) : (
          <>
            <Button className="h-12 w-full text-base" disabled={!canSave} onClick={save}>
              {e ? 'Сохранить изменения' : 'Добавить'}
            </Button>
            {!canSave && <p className="mt-2 text-center text-xs text-muted-foreground">{lat == null ? 'Укажите место на карте или нажмите «Где я»' : !kind ? 'Выберите вид объекта' : 'Впишите название'}</p>}
          </>
        )}
      </div>
    </div>
  )
}
