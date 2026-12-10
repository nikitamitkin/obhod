// Локальный запуск server/Code.gs без Google: те же функции, листы в памяти, состояние в JSON.
// Подражает таблице там, где это влияет на код: строки из цифр становятся числами, ведущий апостроф убирается.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

const CODE = path.join(import.meta.dirname, 'Code.gs')

function cellValue(v) {
  if (typeof v !== 'string') return v ?? ''
  if (v.startsWith("'")) return v.slice(1)
  if (/^[=+@]/.test(v)) return `#FORMULA ${v}` // как в Sheets: без апострофа текст стал бы формулой; тесты это ловят
  if (/^-?\d+(\.\d+)?$/.test(v) && v.length < 16) return Number(v)
  return v
}

export function createRuntime({ dataPath, statePath }) {
  let state
  if (statePath && fs.existsSync(statePath)) {
    state = JSON.parse(fs.readFileSync(statePath, 'utf8'))
  } else {
    const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'))
    state = { sheets: {}, props: {} }
    for (const [name, rows] of Object.entries(data)) state.sheets[name] = rows.map((r) => r.map(cellValue))
  }
  state.max ??= {} // число строк листа, как в таблице: новый лист 1000 строк, за краем getRange падает
  const save = () => statePath && fs.writeFileSync(statePath, JSON.stringify(state))
  const cache = new Map()

  class Range {
    constructor(name, r, c, nr, nc) { Object.assign(this, { name, r, c, nr, nc }) }
    getValues() {
      const rows = state.sheets[this.name]
      const out = []
      for (let i = 0; i < this.nr; i++) {
        const row = rows[this.r - 1 + i] || []
        out.push(Array.from({ length: this.nc }, (_, j) => row[this.c - 1 + j] ?? ''))
      }
      return out
    }
    setValues(values) {
      if (values.length !== this.nr || values.some((v) => v.length !== this.nc)) throw new Error('setValues: размер не совпадает')
      const rows = state.sheets[this.name]
      values.forEach((v, i) => {
        const row = rows[this.r - 1 + i] || (rows[this.r - 1 + i] = [])
        v.forEach((x, j) => { row[this.c - 1 + j] = cellValue(typeof x === 'number' ? x : String(x)) })
      })
      for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = []
      return this
    }
  }
  class Sheet {
    constructor(name) { this.name = name }
    rows() { return state.sheets[this.name] }
    getLastRow() { return this.rows().length }
    getLastColumn() { return Math.max(0, ...this.rows().map((r) => r.length)) }
    getMaxRows() { return Math.max(state.max[this.name] ?? 1000, this.rows().length) }
    insertRowsAfter(after, n) { state.max[this.name] = this.getMaxRows() + n }
    getMaxColumns() { return Math.max(state.max['cols:' + this.name] ?? 26, this.getLastColumn()) }
    insertColumnsAfter(after, n) { state.max['cols:' + this.name] = this.getMaxColumns() + n }
    getRange(r, c, nr = 1, nc = 1) {
      if (r + nr - 1 > this.getMaxRows()) throw new Error(`getRange: строка ${r + nr - 1} за краем листа «${this.name}»`)
      if (c + nc - 1 > this.getMaxColumns()) throw new Error(`getRange: колонка ${c + nc - 1} за краем листа «${this.name}»`)
      return new Range(this.name, r, c, nr, nc)
    }
    getDataRange() { return new Range(this.name, 1, 1, this.getLastRow(), this.getLastColumn()) }
    appendRow(values) { this.rows().push(values.map((x) => cellValue(typeof x === 'number' ? x : String(x)))) }
    setFrozenRows() {}
  }
  const ss = {
    getSheetByName: (n) => (state.sheets[n] ? new Sheet(n) : null),
    insertSheet: (n) => { state.sheets[n] = []; return new Sheet(n) },
    setSpreadsheetTimeZone: (tz) => { state.props.__tz = tz },
  }
  const globals = {
    console,
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    Utilities: {
      computeHmacSha256Signature: (v, k) => Array.from(crypto.createHmac('sha256', k).update(v, 'utf8').digest()).map((b) => (b > 127 ? b - 256 : b)),
      DigestAlgorithm: { MD5: 'md5' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (alg, v) => Array.from(crypto.createHash(alg).update(String(v), 'utf8').digest()).map((b) => (b > 127 ? b - 256 : b)),
      base64EncodeWebSafe: (bytes) => Buffer.from(bytes.map((b) => b & 255)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      getUuid: () => crypto.randomUUID(),
      formatDate: (d, tz) => {
        const p = Object.fromEntries(new Intl.DateTimeFormat('ru-RU', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(d).map((x) => [x.type, x.value]))
        return `${p.day}.${p.month}.${p.year} ${p.hour}:${p.minute}:${p.second}`
      },
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => state.props[k] ?? null, setProperty: (k, v) => { state.props[k] = v } }) },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => { const e = cache.get(k); return e && e.exp > Date.now() ? e.v : null },
        put: (k, v, sec) => cache.set(k, { v, exp: Date.now() + sec * 1000 }),
        remove: (k) => cache.delete(k),
      }),
    },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (s) => ({ s, setMimeType() { return this }, getContent() { return this.s } }),
    },
  }
  let ctx
  let mtime = 0
  const load = () => { // перечитываем Code.gs, если он поменялся: локальный сервер не нужно перезапускать
    const m = fs.statSync(CODE).mtimeMs
    if (m === mtime) return
    mtime = m
    ctx = vm.createContext({ ...globals })
    vm.runInContext(fs.readFileSync(CODE, 'utf8'), ctx, { filename: 'Code.gs' })
  }
  load()
  ctx.setup()
  save()
  return {
    post(body) {
      load()
      const out = ctx.doPost({ postData: { contents: body } }).getContent()
      save()
      return out
    },
    sheet: (name) => state.sheets[name],
    setMaxRows: (name, n) => { state.max[name] = n },
    setMaxColumns: (name, n) => { state.max['cols:' + name] = n; save() },
    setHeader: (name, header) => { state.sheets[name][0] = header.slice(); state.sheets[name].forEach((row, i) => { if (i) row.length = Math.min(row.length, header.length) }); save() },
  }
}
