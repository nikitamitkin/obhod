// Сквозная проверка данных: день обхода на копии таблицы, несколько волонтёров, правки, работа без сети.
// Запуск: node server/test_data.mjs <путь к 261210_обход_таблица.json>
// Логику телефона (последняя отметка по строке, состояние карточки) берём из src/lib/derive.ts, собрав его rolldown.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'rolldown'
import { createRuntime } from './harness.mjs'

const dataPath = process.argv[2]
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'obhod-data-'))
const rt = createRuntime({ dataPath, statePath: path.join(tmp, 'state.json') })
const call = (o) => JSON.parse(rt.post(JSON.stringify(o)))

await build({ input: path.join(import.meta.dirname, '../src/lib/derive.ts'), output: { file: path.join(tmp, 'derive.mjs'), format: 'esm' }, logLevel: 'silent' })
const { buildCards, cardState, latestByRow, effectiveMarks } = await import(pathToFileURL(path.join(tmp, 'derive.mjs')).href)

const users = JSON.parse(fs.readFileSync(dataPath, 'utf8'))['Пользователи'].slice(1)
const byRole = (r) => users.filter((u) => u[2] === r)
const login = (u) => {
  const r = call({ action: 'login', login: u[0], pin: u[1] })
  assert.ok(r.ok, 'вход ' + u[2])
  return { token: r.token, user: r.user }
}
const [v1, v2, v3] = byRole('volunteer').slice(0, 3).map(login)
const adm = login(byRole('admin')[0])
const tst = login(byRole('test')[0])

const objects = call({ action: 'bootstrap', token: v1.token }).objects
const cardsOf = (city) => buildCards(objects, city)
const arh = cardsOf('Архангельск')
const sev = cardsOf('Северодвинск')
const retail = (cs) => cs.filter((c) => c.slots.some((s) => s.retail))
const plain = (cs) => cs.filter((c) => !c.slots.some((s) => s.retail))

let n = 0
const opId = () => `op-${++n}-${Math.random().toString(36).slice(2, 8)}`
const T0 = Date.UTC(2026, 11, 12, 6, 0, 0) // 12.12.2026 09:00 по Москве и Архангельску
const expected = new Map() // id строки -> { status, login, ts }
const markOp = (who, card, statuses, ts, extra = {}) => {
  const items = card.slots.map((s, i) => ({ id: s.id, status: statuses[i % statuses.length] }))
  const op = { op: opId(), type: 'mark', ts, card: card.id, items, comment: extra.comment ?? '', fixName: extra.fixName ?? '', fixAddress: extra.fixAddress ?? '', lat: extra.lat ?? null, lon: extra.lon ?? null }
  op._who = who
  return op
}
const remember = (op) => {
  for (const it of op.items) {
    const prev = expected.get(it.id)
    if (!prev || op.ts >= prev.ts) expected.set(it.id, { status: it.status, login: op._who.user.login, label: op._who.user.label, ts: op.ts })
  }
}
const send = (who, ops) => {
  const clean = ops.map(({ _who, ...o }) => o)
  return call({ action: 'sync', token: who.token, ops: clean })
}
const rowsOf = () => {
  const [h, ...rows] = rt.sheet('Отметки')
  return rows.map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]])))
}

// 1. Первый волонтёр в сети: 10 магазинов (по 4 строки, часть строк новые виды) и 5 школ
const online = [
  ...retail(arh).slice(0, 10).map((c, i) => markOp(v1, c, i % 2 ? ['есть', 'нет', 'нет', 'есть'] : ['есть'], T0 + i * 60000, { lat: 64.5372, lon: 40.5164 })),
  ...plain(arh).slice(0, 5).map((c, i) => markOp(v1, c, ['есть'], T0 + (20 + i) * 60000)),
]
let r = send(v1, online)
assert.equal(r.rejected.length, 0, 'все отметки первого волонтёра приняты')
assert.equal(r.acked.length, online.length)
online.forEach(remember)
assert.ok(online.some((o) => o.items.some((it) => it.id.includes(':'))), 'среди отметок есть новые виды торговли')

// 2. Второй волонтёр весь день без сети: 60 отметок по Северодвинску, среди них исправления
const offline = []
sev.slice(0, 55).forEach((c, i) => offline.push(markOp(v2, c, c.slots.some((s) => s.retail) ? ['есть', 'есть', 'нет', 'нет'] : ['есть'], T0 + i * 90000)))
sev.slice(0, 5).forEach((c, i) => offline.push(markOp(v2, c, ['не определить'], T0 + (100 + i) * 90000, { comment: 'Закрыто, откроется в 10:00' })))
// телефон шлёт пачками по 50, как store.sync; ответ на первую пачку теряется, и телефон шлёт её снова
const b1 = offline.slice(0, 50)
send(v2, b1) // ответ потерян
r = send(v2, b1)
assert.equal(r.acked.length, 50, 'повтор пачки подтверждён')
r = send(v2, offline.slice(50))
assert.equal(r.acked.length, 10)
offline.forEach(remember)
const opsInSheet = rowsOf().map((x) => x.op)
assert.equal(new Set(opsInSheet).size, online.length + offline.length, 'каждая отметка записана один раз')
assert.equal(opsInSheet.length, [...online, ...offline].reduce((a, o) => a + o.items.length, 0), 'строк в журнале столько же, сколько ответов')

// 3. Спорный объект: третий волонтёр отметил в сети в 11:00, второй без сети ещё в 10:30, его отметка пришла позже
const disputed = plain(arh)[7]
const late = markOp(v3, disputed, ['нет'], T0 + 120 * 60000, { comment: 'Другая организация' })
const early = markOp(v2, disputed, ['есть'], T0 + 90 * 60000)
send(v3, [late])
send(v2, [early])
remember(late)
remember(early)
assert.equal(expected.get(disputed.slots[0].id).login, v3.user.login, 'действует отметка, поставленная позже, а не пришедшая позже')

// 4. Волонтёр исправляет свой ответ: в журнале обе строки, действует новая
const fix = markOp(v1, retail(arh)[1], ['нет'], T0 + 200 * 60000, { comment: 'Не продают', fixName: 'Северянка', fixAddress: 'соседний дом 3' })
send(v1, [fix])
remember(fix)

// 5. Ошибки отклоняются целиком и не портят журнал
const before = rt.sheet('Отметки').length
r = send(v1, [
  { op: opId(), type: 'mark', ts: T0, card: 'x', items: [{ id: plain(arh)[0].slots[0].id, status: 'не определить' }], comment: ' ' },
  { op: opId(), type: 'mark', ts: T0, card: 'x', items: [{ id: plain(arh)[0].slots[0].id, status: 'может быть' }], comment: '' },
  { op: opId(), type: 'mark', ts: T0, card: 'x', items: [{ id: `${plain(arh)[0].id}:ALC`, status: 'есть' }], comment: '' },
])
assert.equal(r.rejected.length, 3, 'пустой комментарий, неизвестный статус и вид торговли у школы отклонены')
assert.equal(rt.sheet('Отметки').length, before, 'отклонённое не записано')

// 6. Опасный и длинный текст
const long = markOp(v1, plain(arh)[9], ['есть'], T0 + 300 * 60000, { comment: '=IMPORTXML("http://x")' + 'а'.repeat(2000) })
send(v1, [long])
remember(long)
const longRow = rowsOf().find((x) => x.op === long.op)
assert.ok(longRow.комментарий.startsWith('=IMPORTXML'), 'формула записана текстом (в таблице с апострофом)')
assert.ok(longRow.комментарий.length <= 1000, 'комментарий обрезан до 1000 знаков')

// 7. Авторство и время в каждой строке журнала
const sentBy = new Map([...online, ...offline, late, early, fix, long].map((o) => [o.op, o]))
for (const row of rowsOf()) {
  const o = sentBy.get(row.op)
  assert.ok(o, 'в журнале только отправленные отметки')
  assert.equal(String(row.логин), o._who.user.login, 'логин автора')
  assert.equal(row.подпись, o._who.user.label, 'подпись автора')
  assert.equal(row.роль, 'volunteer')
  assert.equal(Number(row.ts), o.ts, 'время отметки с телефона')
  assert.match(row.время_отметки, /^\d\d\.\d\d\.2026 \d\d:\d\d:\d\d$/)
  const it = o.items.find((x) => x.id === row.id)
  assert.ok(it && row.статус === it.status, 'статус строки')
  const obj = objects.find((x) => x.id === row.id)
  if (obj) assert.equal(row.вид, obj.kind, 'вид строки списка')
  else assert.match(row.id, /:(PROD|ALC|TOB|FOOD)$/, 'новый вид торговли')
  assert.equal(row.карточка, o.card, 'карточка')
}
const offRow = rowsOf().find((x) => x.op === offline[0].op)
assert.equal(offRow.время_отметки, '12.12.2026 09:00:00', 'время отметки без сети: когда отметили, а не когда отправили')
assert.notEqual(offRow.время_отправки, offRow.время_отметки, 'время отправки записано отдельно')
assert.equal(rowsOf().find((x) => x.op === online[0].op).широта_волонтёра, 64.5372, 'место волонтёра записано')
assert.equal(rowsOf().find((x) => x.op === fix.op).название_на_месте, 'Северянка', 'исправленное название записано')

// 8. Итог по журналу (как будут считать в отчёте) совпадает с задуманным
const lastBy = new Map()
for (const row of rowsOf()) {
  const p = lastBy.get(row.id)
  if (!p || Number(row.ts) >= Number(p.ts)) lastBy.set(row.id, row)
}
assert.equal(lastBy.size, expected.size, 'число отмеченных строк')
for (const [id, e] of expected) {
  assert.equal(lastBy.get(id).статус, e.status, 'итоговый статус ' + id)
  assert.equal(String(lastBy.get(id).логин), e.login, 'автор итогового ответа ' + id)
}

// 9. Другой волонтёр открывает приложение: видит то же, что в журнале, с подписями авторов
const seen = call({ action: 'bootstrap', token: v3.token })
const latest = latestByRow(effectiveMarks(seen.marks, [], v3.user))
for (const [id, e] of expected) {
  assert.equal(latest.get(id)?.status, e.status, 'телефон видит итоговый статус ' + id)
  assert.equal(latest.get(id)?.label, e.label, 'телефон видит автора ' + id)
}
const states = (cs) => cs.map((c) => cardState(c, latest))
const sevStates = states(sev.slice(0, 55))
assert.equal(sevStates.slice(0, 5).filter((s) => s === 'unknown').length, 5, '«не определить» поверх утренних ответов')
assert.ok(sevStates.slice(5).every((s) => s === 'yes'), 'остальные объекты Северодвинска проверены')
assert.equal(cardState(disputed, latest), 'no', 'спорный объект: последний по времени ответ')

// 10. Очередь телефона без сети видна сразу, до отправки
const pendingOp = markOp(v1, plain(arh)[12], ['нет'], T0 + 400 * 60000)
const local = latestByRow(effectiveMarks(seen.marks, [pendingOp], v1.user))
assert.equal(local.get(plain(arh)[12].slots[0].id)?.pending, true, 'неотправленная отметка помечена')
assert.equal(local.get(plain(arh)[12].slots[0].id)?.status, 'нет')

// 11. Тестовые логины и волонтёры не видят отметок друг друга
assert.equal(call({ action: 'bootstrap', token: tst.token }).marks.length, 0, 'тестовый логин не видит работы волонтёров')
send(tst, [markOp(tst, plain(arh)[0], ['нет'], T0 + 500 * 60000)])
assert.equal(call({ action: 'bootstrap', token: v1.token }).marks.filter((m) => m.login === tst.user.login).length, 0, 'волонтёр не видит тестовых отметок')
assert.equal(rowsOf().filter((x) => x.роль === 'test').length, 1, 'тестовая отметка записана с ролью test')

// 12. Новые объекты: свой правит и удаляет, чужой нет, координатор может
r = send(v1, [{ op: opId(), type: 'add', ts: T0 + 1, id: 'ARH-N-TEST1', city: 'Архангельск', kind: 'Табак, Алкоголь', objType: 'ларёк', name: 'Табак у остановки', address: 'Троицкий, 52', lat: 64.53, lon: 40.52, comment: '' }])
assert.equal(r.rejected.length, 0)
r = send(v2, [{ op: opId(), type: 'add', ts: T0 + 2, id: 'ARH-N-TEST1', city: 'Архангельск', kind: 'Табак', name: 'Чужая правка', lat: 64.53, lon: 40.52 }])
assert.equal(r.rejected[0]?.reason, 'not_owner', 'чужой объект не править')
r = send(adm, [{ op: opId(), type: 'add', ts: T0 + 3, id: 'ARH-N-TEST1', city: 'Архангельск', kind: 'Табак, Алкоголь', name: 'Табак и пиво у остановки', lat: 64.53, lon: 40.52 }])
assert.equal(r.rejected.length, 0, 'координатор правит любой объект')
const nh = rt.sheet('Новые')[0]
const addedRows = rt.sheet('Новые').filter((x) => x[nh.indexOf('id')] === 'ARH-N-TEST1')
const addedRow = addedRows.at(-1)
assert.equal(addedRow[nh.indexOf('название')], 'Табак и пиво у остановки')
assert.equal(String(addedRow[nh.indexOf('логин')]), byRole('admin')[0][0], 'в последней строке видно, кто правил')
assert.deepEqual(addedRows.map((x) => x[nh.indexOf('действие')]), ['добавлен', 'изменён'], 'правка дописана в журнал, первая строка сохранена')
const shown = call({ action: 'sync', token: v2.token, ops: [] }).added.filter((a) => a.id === 'ARH-N-TEST1')
assert.ok(shown.length === 1 && shown[0].name === 'Табак и пиво у остановки' && shown[0].login === v1.user.login, 'телефон видит один объект в последнем состоянии, автор прежний')

// 13. Логин удалили из листа «Пользователи»: его токен больше не работает
rt.sheet('Пользователи').splice(rt.sheet('Пользователи').findIndex((x) => String(x[0]) === v3.user.login), 1)
assert.equal(call({ action: 'sync', token: v3.token, ops: [] }).error, 'auth', 'удалённый логин отключён')

console.log(`Данные: все проверки пройдены. Отметок ${sentBy.size + 1}, строк в журнале ${rowsOf().length}, строк объектов с ответом ${expected.size}.`)
