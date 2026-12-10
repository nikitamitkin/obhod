// Сквозная проверка настоящего сервера: чтение, запись, правка, авторство, видимость, повторы, отпечаток списка.
// Пишет в таблицу тестовые строки (роль test, волонтёрам и в «Итог» не видны) и один вход координатора без отметок. PIN не печатаются.
// Запуск: node server/live_check.mjs <адрес /exec> <путь к 261210_обход_таблица.json>
import fs from 'node:fs'
import assert from 'node:assert/strict'

const [url, dataPath] = process.argv.slice(2)
const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'))
const [head, ...users] = data['Пользователи']
const U = Object.fromEntries(users.map((u) => [String(u[head.indexOf('Логин')]), String(u[head.indexOf('PIN')])]))
const times = []
const post = async (o) => {
  const t0 = Date.now()
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(o) })
  const j = JSON.parse(await r.text())
  times.push(Date.now() - t0)
  return j
}
const ok = (name, cond) => { assert.ok(cond, name); console.log('✓', name) }
const login = async (l, dev) => post({ action: 'login', login: l, pin: U[l], dev, devDesc: 'проверка Claude · node' })

ok('старый логин 101 больше не входит', (await post({ action: 'login', login: '101', pin: '1234' })).error === 'wrong')
const a = await login('701', 'tsta701x')
const b = await login('702', 'tstb702x')
ok('входят тестовые 701 и 702', a.ok && b.ok && a.user.role === 'test')
const boot = await post({ action: 'bootstrap', token: a.token, dev: 'tsta701x' })
const objs = boot.objects
ok('список: 330 строк, 259 карточек', objs.length === 330 && new Set(objs.map((o) => o.card)).size === 259)
ok('при входе приходит отпечаток списка', typeof boot.objVer === 'string' && boot.objVer.length >= 8)
let v = await post({ action: 'sync', token: a.token, dev: 'tsta701x', ops: [], objVer: boot.objVer })
ok('тот же отпечаток: список заново не шлётся', v.ok && !v.objects)
v = await post({ action: 'sync', token: a.token, dev: 'tsta701x', ops: [], objVer: 'old' })
ok('старый отпечаток: список приходит заново', v.objects?.length === 330 && v.objVer === boot.objVer)
const X = objs.find((o) => o.city === 'Новодвинск')
const shop = objs.find((o) => o.kind === 'Продуктовые магазины' && !objs.some((y) => y.card === o.card && y.kind === 'Табак'))
const stamp = Date.now()
const opA = { op: `chk-${stamp}-a`, type: 'mark', ts: stamp, items: [{ id: X.id, status: 'есть' }, { id: `${shop.card}:TOB`, status: 'нет' }], comment: '' }
let r = await post({ action: 'sync', token: a.token, dev: 'tsta701x', ops: [opA] })
ok('701 записал отметку по двум строкам (одна из них новый вид у магазина)', r.acked.includes(opA.op) && r.marks.filter((m) => m.op === opA.op).length === 2)
r = await post({ action: 'sync', token: b.token, dev: 'tstb702x', ops: [] })
const seen = r.marks.filter((m) => m.op === opA.op)
ok('702 видит отметку 701 с его подписью', seen.length === 2 && seen.every((m) => m.login === '701' && m.label === 'Тест 701'))
const opB = { op: `chk-${stamp}-b`, type: 'mark', ts: stamp + 60000, items: [{ id: X.id, status: 'нет' }], comment: 'закрыто, табличка' }
r = await post({ action: 'sync', token: a.token, dev: 'tsta701x', ops: [opB] })
r = await post({ action: 'sync', token: b.token, dev: 'tstb702x', ops: [] })
const forX = r.marks.filter((m) => m.id === X.id && m.op.startsWith(`chk-${stamp}`)).sort((p, q) => q.ts - p.ts)
ok('правка не стирает прежнюю отметку, последняя по времени «нет»', forX.length === 2 && forX[0].status === 'нет' && forX[0].comment === 'закрыто, табличка')
r = await post({ action: 'sync', token: b.token, dev: 'tstb702x', ops: [{ op: `chk-${stamp}-c`, type: 'mark', ts: stamp + 1, items: [{ id: X.id, status: 'не определить' }], comment: ' ' }] })
ok('«не определить» без комментария отклонено', r.rejected.some((x) => x.op === `chk-${stamp}-c`))
const nid = `NOV-N-T${String(stamp).slice(-5)}`
const add = { op: `chk-${stamp}-d`, type: 'add', ts: stamp + 2, id: nid, city: 'Новодвинск', kind: 'Табак', objType: 'киоск', name: 'Проверочный киоск', address: 'улица 50-летия Октября, 3', lat: 64.418, lon: 40.82 }
r = await post({ action: 'sync', token: a.token, dev: 'tsta701x', ops: [add] })
ok('701 добавил объект', r.added.some((x) => x.id === nid && x.name === 'Проверочный киоск' && x.login === '701'))
r = await post({ action: 'sync', token: b.token, dev: 'tstb702x', ops: [{ ...add, op: `chk-${stamp}-e`, ts: stamp + 3, name: 'Чужая правка' }] })
ok('702 не может править чужой объект', r.rejected.some((x) => x.reason === 'not_owner'))
r = await post({ action: 'sync', token: a.token, dev: 'tsta701x', ops: [{ ...add, op: `chk-${stamp}-f`, ts: stamp + 4, name: 'Проверочный киоск у остановки' }] })
ok('701 поправил название своего объекта, автор прежний', r.added.find((x) => x.id === nid).name === 'Проверочный киоск у остановки' && r.added.find((x) => x.id === nid).login === '701')
r = await post({ action: 'sync', token: a.token, dev: 'tsta701x', ops: [{ op: `chk-${stamp}-g`, type: 'remove', ts: stamp + 5, id: nid }] })
ok('701 удалил свой объект (последняя строка журнала с пометкой)', r.added.filter((x) => x.id === nid).length === 1 && r.added.find((x) => x.id === nid).deleted === true)
const before = r.marks.length
r = await post({ action: 'sync', token: a.token, dev: 'tsta701x', ops: [opA, opB] })
ok('повтор уже принятых отметок не создаёт строк', r.acked.length === 2 && r.marks.length === before)
const c = await login('705', 'tstc705x')
ok('подпись берётся из таблицы при входе', c.user.label === 'Тест 705')
const adm = await login('801', 'tstadm8x')
r = await post({ action: 'sync', token: adm.token, dev: 'tstadm8x', ops: [] })
ok('координатор входит и не видит тестовых отметок', adm.ok && adm.user.role === 'admin' && !r.marks.some((m) => m.op.startsWith(`chk-${stamp}`)))
console.log('ответ сервера, мс: мин', Math.min(...times), 'медиана', times.sort((p, q) => p - q)[times.length >> 1], 'макс', Math.max(...times))
console.log('метка проверки', stamp, 'объект', X.id, 'магазин', shop.card, 'новый', nid)
