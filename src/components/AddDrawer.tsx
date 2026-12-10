import { Crosshair, LocateFixed, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from '@/components/ui/drawer'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { CITY_CODES, KINDS, short } from '@/lib/kinds'
import { useStore } from '@/lib/store'
import type { Added, Obj } from '@/lib/types'
import { shortId, uid, when } from '@/lib/util'

export interface AddDraft {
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
  const [kind, setKind] = useState(draft.kind ?? e?.kind ?? '')
  const [objType, setObjType] = useState(draft.objType ?? e?.type ?? '')
  const [name, setName] = useState(draft.name ?? e?.name ?? '')
  const [address, setAddress] = useState(draft.address ?? e?.address ?? '')
  const [comment, setComment] = useState(draft.comment ?? e?.comment ?? '')
  const lat = draft.lat ?? e?.lat
  const lon = draft.lon ?? e?.lon
  const types = useMemo(() => [...new Set(objects.filter((o) => o.kind === kind).map((o) => o.type))].sort(), [objects, kind])
  const current = (): AddDraft => ({ edit: e, lat, lon, address, kind, objType, name, comment })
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
    if (!e || !confirm('Удалить добавленный объект?')) return
    enqueue({ type: 'remove', op: uid(), ts: Date.now(), id: e.id, city })
    toast.success('Объект удалён')
    onClose()
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 pt-3 pb-4">
        <div>
          <DrawerTitle className="text-xl font-semibold">{e ? (readOnly ? 'Добавлен на месте' : 'Добавленный объект') : 'Новый объект'}</DrawerTitle>
          <DrawerDescription className="mt-1 text-sm">
            {e ? `${e.label}, ${when(e.ts)}${e.pending ? ', ждёт отправки' : ''}` : 'Объект нужного вида, которого нет в списке. Без фотографий.'}
          </DrawerDescription>
        </div>

        <div className="space-y-2">
          <Label>Место</Label>
          <div className="text-sm">{lat != null ? (address ? `Точка у дома: ${address}` : 'Точка выбрана на карте') : <span className="text-muted-foreground">Точка не указана</span>}</div>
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
          <Label htmlFor="kind">Вид объекта</Label>
          <select
            id="kind"
            value={kind}
            disabled={readOnly}
            onChange={(ev) => setKind(ev.target.value)}
            className="h-12 w-full rounded-lg border border-input bg-transparent px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <option value="" disabled>
              Выберите вид
            </option>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {short(k)}
              </option>
            ))}
          </select>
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
            {!canSave && <p className="mt-2 text-center text-xs text-muted-foreground">{lat == null ? 'Укажите место на карте или нажмите «Где я»' : 'Нужны вид и название'}</p>}
          </>
        )}
      </div>
    </div>
  )
}
