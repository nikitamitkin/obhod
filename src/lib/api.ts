import { deviceId } from './device'

const API_URL = (import.meta.env.VITE_API_URL as string | undefined) || ''

export const hasServer = Boolean(API_URL)

export class ApiError extends Error {
  code: string
  data: Record<string, unknown>
  constructor(code: string, message: string, data: Record<string, unknown> = {}) {
    super(message)
    this.code = code
    this.data = data
  }
}

const MESSAGES: Record<string, string> = {
  wrong: 'Неверный логин или PIN',
  locked: 'Слишком много попыток. Подождите 15 минут',
  auth: 'Вход устарел, войдите заново',
  network: 'Нет связи с сервером',
  server: 'Ошибка сервера',
  no_server: 'Сервер ещё не подключён',
}

export function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'wrong' && typeof e.data.left === 'number' && e.data.left < 3) {
      return `${MESSAGES.wrong}. Осталось попыток: ${e.data.left}`
    }
    return MESSAGES[e.code] || e.message
  }
  return MESSAGES.network
}

/** POST с телом JSON и типом text/plain: Apps Script отвечает без предварительного запроса CORS. */
export async function call<T>(payload: Record<string, unknown>, timeoutMs = 25000): Promise<T> {
  if (!API_URL) throw new ApiError('no_server', MESSAGES.no_server)
  // Для проверки без сети на компьютере: в консоли window.__offline = true (только в режиме разработки)
  if (import.meta.env.DEV && (window as unknown as { __offline?: boolean }).__offline) throw new ApiError('network', MESSAGES.network)
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  let text: string
  try {
    const res = await fetch(API_URL, {
      method: 'POST',
      body: JSON.stringify({ ...payload, dev: deviceId() }),
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      redirect: 'follow',
      signal: ctrl.signal,
    })
    text = await res.text()
  } catch {
    throw new ApiError('network', MESSAGES.network)
  } finally {
    clearTimeout(timer)
  }
  let data: Record<string, unknown>
  try {
    data = JSON.parse(text)
  } catch {
    throw new ApiError('server', MESSAGES.server)
  }
  if (!data.ok) throw new ApiError(String(data.error || 'server'), String(data.message || MESSAGES.server), data)
  return data as T
}
