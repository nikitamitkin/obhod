import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { useConfirm } from '@/lib/confirm'

export function ConfirmHost() {
  const ask = useConfirm((s) => s.ask)
  const done = (v: boolean) => {
    ask?.resolve(v)
    useConfirm.setState({ ask: null })
  }
  return (
    <AlertDialog open={!!ask} onOpenChange={(v) => !v && done(false)}>
      <AlertDialogContent className="max-w-sm">
        <AlertDialogTitle className="text-lg">{ask?.text}</AlertDialogTitle>
        <AlertDialogDescription className="sr-only">Подтверждение действия</AlertDialogDescription>
        <AlertDialogFooter className="grid grid-cols-2 gap-2">
          <AlertDialogCancel className="h-12 text-base" onClick={() => done(false)}>
            Отмена
          </AlertDialogCancel>
          <AlertDialogAction className="h-12 text-base" onClick={() => done(true)}>
            {ask?.ok}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
