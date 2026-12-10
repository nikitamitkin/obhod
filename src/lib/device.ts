/**
 * Метка телефона для журнала: координатор видит, с какого телефона вошли и отправили отметки.
 * Номер устройства случайный, создаётся один раз и живёт в памяти браузера; имени и номера телефона здесь нет.
 */
const KEY = 'obhod-device'

export function deviceId(): string {
  try {
    let id = localStorage.getItem(KEY)
    if (!id) {
      // буквы и цифры без похожих (0/o, 1/l), первая буква: таблица не превратит номер в число
      const abc = 'abcdefghjkmnpqrstuvwxyz23456789'
      const rnd = crypto.getRandomValues(new Uint8Array(8))
      id = Array.from(rnd, (b, i) => (i === 0 ? abc.slice(0, 23) : abc)[b % (i === 0 ? 23 : abc.length)]).join('')
      localStorage.setItem(KEY, id)
    }
    return id
  } catch {
    return ''
  }
}

type UAData = { platform?: string; getHighEntropyValues?: (h: string[]) => Promise<{ model?: string; platformVersion?: string }> }

/** «Android 14 · SM-A515F · Chrome 131 · 412×915»: система, модель (если браузер её отдаёт), браузер, экран. */
export async function deviceDesc(): Promise<string> {
  const ua = navigator.userAgent
  let os = ''
  let model = ''
  const uad = (navigator as unknown as { userAgentData?: UAData }).userAgentData
  if (uad?.getHighEntropyValues) {
    try {
      const v = await uad.getHighEntropyValues(['model', 'platformVersion'])
      model = v.model || ''
      if (uad.platform) os = uad.platform + (uad.platform === 'Android' && v.platformVersion ? ' ' + v.platformVersion.split('.')[0] : '')
    } catch {
      /* браузер не отдал подробности */
    }
  }
  if (!os) {
    const m = ua.match(/Android [\d.]+|iPhone OS [\d_]+|iPad; CPU OS [\d_]+|Windows NT [\d.]+|Mac OS X [\d_]+/)
    if (m) os = m[0].replace(/_/g, '.').replace('iPhone OS', 'iOS').replace('iPad; CPU OS', 'iPadOS')
  }
  if (!model) {
    const m = ua.match(/Android [\d.]+; ([^;)]+)/)
    if (m && m[1].trim() !== 'K') model = m[1].trim()
    else if (/iPhone/.test(ua)) model = 'iPhone'
    else if (/iPad/.test(ua)) model = 'iPad'
  }
  const b = ua.match(/(YaBrowser|SamsungBrowser|Firefox|FxiOS|CriOS|EdgA|Edg|OPR|Chrome|Version)\/(\d+)/)
  const names: Record<string, string> = { Version: 'Safari', CriOS: 'Chrome', FxiOS: 'Firefox', EdgA: 'Edge', Edg: 'Edge', OPR: 'Opera', YaBrowser: 'Яндекс', SamsungBrowser: 'Samsung' }
  const browser = b ? `${names[b[1]] || b[1]} ${b[2]}` : ''
  const scr = typeof screen !== 'undefined' ? `${screen.width}×${screen.height}` : ''
  return [os, model, browser, scr].filter(Boolean).join(' · ').slice(0, 200)
}
