/**
 * Живой обход: сервер на Google Apps Script при Google Таблице.
 * @OnlyCurrentDoc  доступ только к этой таблице, а не ко всем таблицам владельца
 *
 * Листы таблицы:
 *   «Объекты»       объекты участков (загружается из xlsx, признака «в базе» нет: обход вслепую);
 *   «Пользователи»  логин, PIN, роль (admin, volunteer, test), подпись в приложении, заметка;
 *   «Отметки»       журнал: каждая отметка отдельной строкой, ничего не перезаписывается;
 *   «Новые»         журнал объектов, которые волонтёры добавили на месте: добавление, каждая правка и удаление отдельной строкой;
 *   «Входы»         попытки входа.
 * Листы «Отметки», «Новые» и «Входы» создаёт функция setup(), её нужно запустить один раз.
 *
 * У магазинов и кафе волонтёр отвечает по всем четырём видам торговли и питания. Если вида у карточки в списке нет,
 * id отметки «карточка:код» (ARH-017:ALC): так видно, где в списке не хватает вида.
 *
 * Отметки тестовых логинов (роль test) видят только тестовые логины, в обработке их отбрасывают.
 * Правки в листе «Объекты» доходят до телефонов сами: в каждом ответе отпечаток списка (objVer), при расхождении сервер шлёт список заново.
 * Запрос без новых отметок читает таблицу без блокировки: блокировка нужна только записи, иначе фоновые обновления встают в очередь.
 * Страница шлёт POST с телом JSON и типом text/plain, чтобы браузер не делал предварительный запрос CORS.
 */

const SHEET = { objects: 'Объекты', users: 'Пользователи', marks: 'Отметки', added: 'Новые', logins: 'Входы' };
const MARK_HEADER = ['время_отметки', 'время_отправки', 'логин', 'подпись', 'роль', 'город', 'id', 'карточка', 'название',
  'вид', 'статус', 'комментарий', 'название_на_месте', 'адрес_на_месте', 'широта_волонтёра', 'долгота_волонтёра', 'ts', 'op', 'телефон'];
const ADDED_HEADER = ['время_отметки', 'время_отправки', 'логин', 'подпись', 'роль', 'город', 'id', 'вид', 'тип', 'название',
  'адрес', 'широта', 'долгота', 'комментарий', 'удалён', 'ts', 'op', 'телефон', 'действие'];
const ACTION = { add: 'добавлен', edit: 'изменён', remove: 'удалён' };
const LOGIN_HEADER = ['время', 'логин', 'результат', 'телефон', 'устройство']; // телефон: случайный номер устройства из браузера
const STATUSES = ['есть', 'нет', 'не определить'];
const RETAIL = { PROD: 'Продуктовые магазины', ALC: 'Алкоголь', TOB: 'Табак', FOOD: 'Общепит' };
const TOKEN_DAYS = 30;
const MAX_FAILS = 5;
const LOCK_MINUTES = 15;
const TZ = 'Europe/Moscow';

function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ss.setSpreadsheetTimeZone(TZ); // время в таблице по Москве (в Архангельске то же время), а не по поясу аккаунта
  [[SHEET.marks, MARK_HEADER], [SHEET.added, ADDED_HEADER], [SHEET.logins, LOGIN_HEADER]].forEach(([name, header]) => {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name);
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, header.length).setValues([header]);
      sh.setFrozenRows(1);
    } else { // лист старой версии: дописать новые колонки в заголовок
      const have = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0].map((h) => String(h).trim());
      if (have.length < header.length && have.every((h, i) => h === header[i])) {
        if (sh.getMaxColumns() < header.length) sh.insertColumnsAfter(sh.getMaxColumns(), header.length - sh.getMaxColumns());
        sh.getRange(1, 1, 1, header.length).setValues([header]);
      }
    }
  });
  secret_();
  return 'ok';
}

function doGet() {
  return json_({ ok: true, service: 'obhod' });
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ ok: false, error: 'bad_request' });
  }
  try {
    return json_(handle_(req));
  } catch (err) {
    return json_({ ok: false, error: 'server', message: String((err && err.message) || err) });
  }
}

function handle_(req) {
  if (req.action === 'ping') return { ok: true, serverTime: Date.now() };
  if (req.action === 'login') return login_(req);
  const user = checkToken_(req.token);
  if (!user) return { ok: false, error: 'auth' };
  if (req.action === 'bootstrap') {
    const pack = objectsPack_();
    return Object.assign({ ok: true, user: publicUser_(user), objects: pack.objects, objVer: pack.ver }, state_(user));
  }
  if (req.action === 'sync') return sync_(user, Array.isArray(req.ops) ? req.ops : [], txt_(req.dev, 16), String(req.objVer || ''));
  return { ok: false, error: 'unknown_action' };
}

/* ---------- вход ---------- */

function login_(req) {
  const login = String(req.login == null ? '' : req.login).trim();
  const pin = String(req.pin == null ? '' : req.pin).trim();
  const dev = [txt_(req.dev, 16), txt_(req.devDesc, 200)];
  const cache = CacheService.getScriptCache();
  const key = 'fail:' + login;
  const fails = Number(cache.get(key) || 0);
  if (fails >= MAX_FAILS) {
    logLogin_(login, 'заблокирован', dev);
    return { ok: false, error: 'locked', minutes: LOCK_MINUTES };
  }
  const user = users_()[login];
  if (!user || user.pin !== pin) {
    cache.put(key, String(fails + 1), LOCK_MINUTES * 60);
    logLogin_(login, 'неверный PIN', dev);
    return { ok: false, error: 'wrong', left: Math.max(0, MAX_FAILS - fails - 1) };
  }
  cache.remove(key);
  logLogin_(login, 'вход', dev);
  const exp = Date.now() + TOKEN_DAYS * 24 * 3600 * 1000;
  const payload = login + '|' + exp;
  return { ok: true, token: payload + '|' + sign_(payload), user: publicUser_(user) };
}

function checkToken_(token) {
  const parts = String(token || '').split('|');
  if (parts.length !== 3) return null;
  const payload = parts[0] + '|' + parts[1];
  if (sign_(payload) !== parts[2] || Number(parts[1]) < Date.now()) return null;
  return users_()[parts[0]] || null;
}

function sign_(payload) {
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(payload, secret_()));
}

function secret_() {
  const props = PropertiesService.getScriptProperties();
  let s = props.getProperty('SECRET');
  if (!s) {
    s = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('SECRET', s);
  }
  return s;
}

function users_() {
  const out = {};
  rows_(SHEET.users).forEach((r) => {
    const login = String(r['Логин']).trim();
    if (!login) return;
    out[login] = {
      login: login,
      pin: String(r['PIN']).trim(),
      role: String(r['Роль'] || 'volunteer').trim(),
      label: String(r['Подпись'] || login).trim(),
    };
  });
  return out;
}

function publicUser_(u) {
  return { login: u.login, role: u.role, label: u.label };
}

function logLogin_(login, result, dev) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET.logins);
  if (sh) sh.appendRow([fmt_(Date.now()), txt_(login, 40), result].concat(dev || ['', '']));
}

/* ---------- данные ---------- */

function objects_() {
  return rows_(SHEET.objects).map((r) => ({
    id: String(r['id']),
    card: String(r['карточка']),
    order: Number(r['порядок']),
    city: String(r['город']),
    address: String(r['адрес']),
    name: String(r['название']),
    kind: String(r['вид']),
    type: String(r['тип']),
    lat: Number(r['широта']),
    lon: Number(r['долгота']),
    byPoint: String(r['по_точке']) === 'да',
  }));
}

/** Список объектов и его отпечаток: по отпечатку телефон узнаёт, что координатор поправил лист «Объекты». */
function objectsPack_() {
  const objects = objects_();
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(objects), Utilities.Charset.UTF_8);
  return { objects: objects, ver: Utilities.base64EncodeWebSafe(digest).slice(0, 12) };
}

function visible_(user, role) {
  return (user.role === 'test') === (String(role) === 'test');
}

function state_(user) {
  const marks = rows_(SHEET.marks).filter((r) => visible_(user, r['роль'])).map((r) => ({
    op: String(r['op']),
    ts: Number(r['ts']),
    login: String(r['логин']),
    label: String(r['подпись']),
    id: String(r['id']),
    card: String(r['карточка']),
    status: String(r['статус']),
    comment: String(r['комментарий']),
    fixName: String(r['название_на_месте']),
    fixAddress: String(r['адрес_на_месте']),
  }));
  const added = foldAdded_(rows_(SHEET.added).filter((r) => visible_(user, r['роль']))).map(({ first, r }) => ({
    op: String(r['op']),
    ts: Number(r['ts']),
    login: String(first['логин']),
    label: String(first['подпись']),
    id: String(r['id']),
    city: String(r['город']),
    kind: String(r['вид']),
    type: String(r['тип']),
    name: String(r['название']),
    address: String(r['адрес']),
    lat: Number(r['широта']),
    lon: Number(r['долгота']),
    comment: String(r['комментарий']),
    deleted: String(r['удалён']) === 'да',
  }));
  return { marks: marks, added: added, serverTime: Date.now() };
}

/** Журнал «Новых» по объектам: first это строка добавления (автор), r это последняя по времени строка (текущее состояние). */
function foldAdded_(rows) {
  const by = {};
  const order = [];
  rows.forEach((r) => {
    const id = String(r['id']);
    if (!id) return;
    const e = by[id];
    if (!e) {
      by[id] = { first: r, r: r };
      order.push(id);
      return;
    }
    if (Number(r['ts']) < Number(e.first['ts'])) e.first = r;
    if (Number(r['ts']) >= Number(e.r['ts'])) e.r = r;
  });
  return order.map((id) => by[id]);
}

/* ---------- приём отметок ---------- */

function sync_(user, ops, dev, objVer) {
  const pack = objectsPack_();
  // пустой лист (координатор перезаливает объекты) не шлём: телефон не потеряет список
  const fresh = objVer === pack.ver || !pack.objects.length ? {} : { objects: pack.objects, objVer: pack.ver };
  if (!ops.length) return Object.assign({ ok: true, acked: [], rejected: [] }, state_(user), fresh);
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const marksSh = ss.getSheetByName(SHEET.marks);
    const addedSh = ss.getSheetByName(SHEET.added);
    if (!marksSh || !addedSh) throw new Error('Не запущена setup()');
    const seen = {};
    rows_(SHEET.marks).forEach((r) => { seen[String(r['op'])] = true; });
    const addedRows = rows_(SHEET.added);
    addedRows.forEach((r) => { seen[String(r['op'])] = true; });
    const addedNow = {}; // id -> { first, r } с учётом строк этой пачки
    foldAdded_(addedRows).forEach((e) => { addedNow[String(e.r['id'])] = e; });
    const rowObj = (values) => {
      const o = {};
      ADDED_HEADER.forEach((h, i) => { o[h] = values[i]; });
      return o;
    };
    const objById = {};
    const retailCards = {};
    const retailKinds = Object.keys(RETAIL).map((k) => RETAIL[k]);
    pack.objects.forEach((o) => {
      objById[o.id] = o;
      if (retailKinds.indexOf(o.kind) >= 0) retailCards[o.card] = o;
    });
    const target = (id) => { // строка списка или вид торговли, которого у карточки в списке нет
      if (objById[id]) return objById[id];
      const m = /^(.+):(PROD|ALC|TOB|FOOD)$/.exec(String(id));
      const base = m && retailCards[m[1]];
      return base ? { id: String(id), card: base.card, city: base.city, name: base.name, kind: RETAIL[m[2]] } : null;
    };
    const now = fmt_(Date.now());
    const newMarks = [];
    const newAdded = [];
    const acked = [];
    const rejected = [];
    ops.slice(0, 200).forEach((op) => {
      const opId = txt_(op && op.op, 64);
      if (!opId) return;
      if (seen[opId]) { acked.push(opId); return; }
      const ts = Number(op.ts) || Date.now();
      if (op.type === 'mark') {
        const raw = Array.isArray(op.items) ? op.items : [];
        const items = raw.filter((it) => it && target(it.id) && STATUSES.indexOf(it.status) >= 0);
        const comment = txt_(op.comment, 1000);
        // отметку с неизвестной строкой не режем молча: отклоняем целиком, телефон покажет предупреждение
        if (!items.length || items.length !== raw.length || (items.some((it) => it.status === 'не определить') && !comment.trim())) {
          rejected.push({ op: opId, reason: 'invalid' });
          return;
        }
        items.forEach((it) => {
          const o = target(it.id);
          newMarks.push([fmt_(ts), now, user.login, user.label, user.role, o.city, o.id, o.card, txt_(o.name, 200), o.kind,
            it.status, comment, txt_(op.fixName, 200), txt_(op.fixAddress, 200), num_(op.lat), num_(op.lon), ts, opId, dev || '']);
        });
      } else if (op.type === 'add' || op.type === 'remove') {
        // каждая правка и удаление ложатся новой строкой: история остаётся, текущее состояние даёт последняя строка по ts
        const id = txt_(op.id, 40);
        const cur = addedNow[id];
        if (cur && String(cur.first['логин']) !== user.login && user.role !== 'admin') {
          rejected.push({ op: opId, reason: 'not_owner' });
          return;
        }
        if (cur && Number(cur.r['ts']) > ts) { // повтор старой правки после потерянного ответа: новая уже записана
          seen[opId] = true;
          acked.push(opId);
          return;
        }
        let values;
        if (op.type === 'remove') {
          if (!cur || String(cur.r['удалён']) === 'да') { // удалять нечего или уже удалён
            seen[opId] = true;
            acked.push(opId);
            return;
          }
          // текст из таблицы снова через txt_: «=…» в названии не должно стать формулой при повторной записи
          values = ADDED_HEADER.map((h) => (typeof cur.r[h] === 'string' ? txt_(cur.r[h], 1000) : cur.r[h]));
        } else {
          const name = txt_(op.name, 200);
          if (!name.trim() || !op.kind) {
            rejected.push({ op: opId, reason: 'invalid' });
            return;
          }
          values = ['', '', '', '', '', txt_(op.city, 40), id, txt_(op.kind, 60), txt_(op.objType, 120), name, txt_(op.address, 200),
            num_(op.lat), num_(op.lon), txt_(op.comment, 1000), '', '', '', '', ''];
        }
        const set = (h, v) => { values[ADDED_HEADER.indexOf(h)] = v; };
        set('время_отметки', fmt_(ts));
        set('время_отправки', now);
        set('логин', user.login);
        set('подпись', user.label);
        set('роль', user.role);
        set('удалён', op.type === 'remove' ? 'да' : '');
        set('ts', ts);
        set('op', opId);
        set('телефон', dev || '');
        set('действие', op.type === 'remove' ? ACTION.remove : cur ? ACTION.edit : ACTION.add);
        newAdded.push(values);
        const r = rowObj(values);
        addedNow[id] = cur ? { first: cur.first, r: r } : { first: r, r: r };
      } else {
        rejected.push({ op: opId, reason: 'unknown_type' });
        return;
      }
      seen[opId] = true;
      acked.push(opId);
    });
    append_(marksSh, newMarks);
    append_(addedSh, newAdded);
    return Object.assign({ ok: true, acked: acked, rejected: rejected }, state_(user), fresh);
  } finally {
    lock.releaseLock();
  }
}

/* ---------- служебное ---------- */

function rows_(name) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  const values = sh.getDataRange().getValues();
  const header = values[0].map((h) => String(h).trim());
  return values.slice(1).map((v) => {
    const r = {};
    header.forEach((h, i) => { r[h] = v[i]; });
    return r;
  });
}

function append_(sh, rows) {
  if (!rows.length) return;
  const last = sh.getLastRow();
  // в новом листе 1000 строк, а getRange за его краем падает: добавляем строки с запасом
  const lack = last + rows.length - sh.getMaxRows();
  if (lack > 0) sh.insertRowsAfter(sh.getMaxRows(), lack + 1000);
  const wide = rows[0].length - sh.getMaxColumns();
  if (wide > 0) sh.insertColumnsAfter(sh.getMaxColumns(), wide);
  sh.getRange(last + 1, 1, rows.length, rows[0].length).setValues(rows);
}

function setCell_(sh, row, col, value) {
  sh.getRange(row, col, 1, 1).setValues([[value]]);
}

function txt_(v, max) {
  let s = String(v == null ? '' : v).slice(0, max || 500);
  if (/^[=+\-@]/.test(s)) s = "'" + s; // текст волонтёра не должен стать формулой
  return s;
}

function num_(v) {
  const n = Number(v);
  return v === null || v === '' || v === undefined || !isFinite(n) ? '' : Math.round(n * 1e6) / 1e6;
}

function fmt_(ts) {
  return Utilities.formatDate(new Date(ts), TZ, 'dd.MM.yyyy HH:mm:ss');
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
