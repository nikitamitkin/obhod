import { create } from 'zustand'

interface Ask {
  text: string
  ok: string
  resolve: (v: boolean) => void
}

/** Вопрос «да или нет» своим окном вместо системного confirm(): крупные кнопки и одинаково на всех телефонах. */
/** Время, до которого касание карты не считается намеренным (только что закрылось меню). */
export const tapGuard = { until: 0 }

export const useConfirm = create<{ ask: Ask | null }>(() => ({ ask: null }))

export function confirmAsk(text: string, ok = 'Да'): Promise<boolean> {
  return new Promise((resolve) => useConfirm.setState({ ask: { text, ok, resolve } }))
}
