// Проверка server/Code.gs на копии данных: node server/test.mjs <путь к 261210_обход_таблица.json>
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRuntime } from './harness.mjs'

const dataPath = process.argv[2]
const statePath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'obhod-')), 'state.json')
const rt = createRuntime({ dataPath, statePath })
const call = (o) => JSON.parse(rt.post(JSON.stringify(o)))
const users = JSON.parse(fs.readFileSync(dataPath, 'utf8'))['Пользователи'].slice(1)
const vol = users.find((u) => u[2] === 'volunteer')
const vol2 = users.filter((u) => u[2] === 'volunteer')[1]
const test = users.find((u) => u[2] === 'test')

// вход
assert.equal(call({ action: 'login', login: vol[0], pin: '0000' }).error, 'wrong')
const ok = call({ action: 'login', login: ' ' + vol[0] + ' ', pin: vol[1] })
assert.ok(ok.ok && ok.token && ok.user.role === 'volunteer', 'вход волонтёра')
assert.equal(call({ action: 'bootstrap', token: ok.token + 'x' }).error, 'auth', 'подделанный токен')
for (let i = 0; i < 5; i++) call({ action: 'login', login: vol2[0], pin: '1' })
assert.equal(call({ action: 'login', login: vol2[0], pin: vol2[1] }).error, 'locked', 'блокировка после 5 ошибок')

// данные вслепую
const boot = call({ action: 'bootstrap', token: ok.token })
assert.equal(boot.objects.length, 330)
assert.ok(!JSON.stringify(boot.objects).match(/в базе|Вбазу|finalest/i), 'в объектах нет признака базы')
const card = boot.objects.filter((o) => o.card === boot.objects.find((x) => x.card && boot.objects.filter((y) => y.card === x.card).length > 1).card)

// отметки
const items = card.map((o, i) => ({ id: o.id, status: i ? 'нет' : 'есть' }))
let r = call({ action: 'sync', token: ok.token, ops: [
  { op: 'op1', type: 'mark', ts: Date.now(), items, comment: '=HYPERLINK("x")' },
  { op: 'op2', type: 'mark', ts: Date.now(), items: [{ id: card[0].id, status: 'не определить' }], comment: '  ' },
  { op: 'op3', type: 'add', ts: 1000, id: 'ARH-N-AAAAA', city: 'Архангельск', kind: 'Табак', name: 'Ларёк', lat: 64.5, lon: 40.5 },
  { op: 'op4', type: 'add', ts: 2000, id: 'ARH-N-AAAAA', city: 'Архангельск', kind: 'Табак', name: 'Ларёк у дома 5', lat: 64.5, lon: 40.5 },
] })
assert.deepEqual(r.acked, ['op1', 'op3', 'op4'])
assert.deepEqual(r.rejected.map((x) => x.op), ['op2'], '«не определить» без комментария отклонено')
assert.equal(r.marks.length, card.length)
assert.equal(r.marks[0].comment, '=HYPERLINK("x")', 'формула записана текстом')
assert.equal(r.added.length, 1)
assert.equal(r.added[0].name, 'Ларёк у дома 5', 'правка в той же пачке')
// повтор пачки после потерянного ответа: без дублей, старая правка не затирает новую
r = call({ action: 'sync', token: ok.token, ops: [
  { op: 'op1', type: 'mark', ts: Date.now(), items, comment: 'x' },
  { op: 'op3', type: 'add', ts: 1000, id: 'ARH-N-AAAAA', city: 'Архангельск', kind: 'Табак', name: 'Ларёк', lat: 64.5, lon: 40.5 },
] })
assert.equal(r.marks.length, card.length)
assert.equal(r.added[0].name, 'Ларёк у дома 5')
// чужой объект править нельзя, удалить свой можно
const ok2 = call({ action: 'login', login: users.filter((u) => u[2] === 'volunteer')[2][0], pin: users.filter((u) => u[2] === 'volunteer')[2][1] })
r = call({ action: 'sync', token: ok2.token, ops: [{ op: 'op5', type: 'remove', ts: 3000, id: 'ARH-N-AAAAA' }] })
assert.equal(r.rejected[0].reason, 'not_owner')
r = call({ action: 'sync', token: ok.token, ops: [{ op: 'op6', type: 'remove', ts: 3000, id: 'ARH-N-AAAAA' }] })
assert.equal(r.added[0].deleted, true)

// у магазина можно отметить вид, которого у карточки в списке нет; у школы нельзя
const shop = boot.objects.find((o) => o.kind === 'Продуктовые магазины')
const school = boot.objects.find((o) => o.kind === 'Образование' && !boot.objects.some((x) => x.card === o.card && x.kind !== 'Образование'))
const hasAlc = boot.objects.some((o) => o.card === shop.card && o.kind === 'Алкоголь')
const extra = `${shop.card}:${hasAlc ? 'FOOD' : 'ALC'}`
r = call({ action: 'sync', token: ok.token, ops: [
  { op: 'op7', type: 'mark', ts: Date.now(), items: [{ id: shop.id, status: 'есть' }, { id: extra, status: 'есть' }], comment: '' },
  { op: 'op8', type: 'mark', ts: Date.now(), items: [{ id: `${school.card}:ALC`, status: 'есть' }], comment: '' },
  { op: 'op8b', type: 'mark', ts: Date.now(), items: [{ id: school.id, status: 'есть' }, { id: 'NOPE-1.1', status: 'есть' }], comment: '' },
] })
assert.deepEqual(r.acked, ['op7'])
assert.deepEqual(r.rejected.map((x) => x.op), ['op8', 'op8b'], 'вид торговли у школы и пачка с неизвестной строкой отклонены целиком')
const extraRow = rt.sheet('Отметки').find((row) => row[6] === extra)
assert.ok(extraRow && extraRow[7] === shop.card && extraRow[9] === (hasAlc ? 'Общепит' : 'Алкоголь'), 'строка нового вида записана с карточкой и видом')

// тестовые логины видят только свои отметки
const t = call({ action: 'login', login: test[0], pin: test[1] })
r = call({ action: 'sync', token: t.token, ops: [{ op: 'op9', type: 'mark', ts: Date.now(), items: [{ id: card[0].id, status: 'есть' }] }] })
assert.equal(r.marks.length, 1)
r = call({ action: 'sync', token: ok.token, ops: [] })
assert.equal(r.marks.length, card.length + 2, 'волонтёр не видит тестовых отметок')

// лист кончился (в новом листе 1000 строк): сервер добавляет строки, а не падает
rt.setMaxRows('Отметки', rt.sheet('Отметки').length)
r = call({ action: 'sync', token: t.token, ops: [{ op: 'op10', type: 'mark', ts: Date.now(), items: [{ id: card[1].id, status: 'нет' }] }] })
assert.deepEqual(r.acked, ['op10'], 'запись за краем листа')

const marks = rt.sheet('Отметки')
assert.equal(marks.length, 1 + card.length + 2 + 1 + 1)
// телефон: номер устройства и описание пишутся при входе, номер устройства в каждой отметке
const okDev = call({ action: 'login', login: test[0], pin: test[1], dev: 'ab12cd34', devDesc: 'Android 14 · SM-A515F · Chrome 131 · 412×915' })
assert.ok(okDev.ok)
const lastLogin = rt.sheet('Входы').at(-1)
assert.deepEqual(Array.from(lastLogin.slice(1), String), [String(test[0]), 'вход', 'ab12cd34', 'Android 14 · SM-A515F · Chrome 131 · 412×915'], 'вход записан с телефоном')
r = call({ action: 'sync', token: okDev.token, dev: 'ab12cd34', ops: [{ op: 'op11', type: 'mark', ts: Date.now(), items: [{ id: card[0].id, status: 'нет' }] }] })
assert.deepEqual(r.acked, ['op11'])
const mh = rt.sheet('Отметки')[0]
assert.equal(rt.sheet('Отметки').at(-1)[mh.indexOf('телефон')], 'ab12cd34', 'отметка записана с телефоном')
// лист старой версии без колонок «телефон»: setup дописывает заголовок, запись идёт в нужную колонку
rt.setHeader('Входы', ['время', 'логин', 'результат'])
rt.setMaxColumns('Входы', 3)
const rt2 = createRuntime({ dataPath, statePath })
assert.deepEqual(Array.from(rt2.sheet('Входы')[0]), ['время', 'логин', 'результат', 'телефон', 'устройство'], 'заголовок старого листа дописан')

console.log('Code.gs: все проверки пройдены;', 'строк в «Отметки»:', marks.length - 1, '; в «Входы»:', rt.sheet('Входы').length - 1)
