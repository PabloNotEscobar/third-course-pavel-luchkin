// Проверка API и базы. Запуск: node test-api.js
// Каждый сценарий работает с временной базой, рабочий data.db не затрагивается.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const Database = require('better-sqlite3');
const { initDatabase } = require('./db');
const { createApp } = require('./server');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'api-'));
let counter = 0;
let passed = 0;

function newDbFile() {
  counter += 1;
  return path.join(dir, `db${counter}.db`);
}

async function startServer(db) {
  const server = createApp(db).listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

async function post(base, body, raw = false) {
  const response = await fetch(base + '/api/transfers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: raw ? body : JSON.stringify(body)
  });
  return { status: response.status, body: await response.json() };
}

function state(db, bookId = 1) {
  const rows = db.prepare('SELECT branch_id, quantity FROM book_stock WHERE book_id = ? ORDER BY branch_id').all(bookId);
  return {
    stock: Object.fromEntries(rows.map((row) => [row.branch_id, row.quantity])),
    sumForBook: rows.reduce((sum, row) => sum + row.quantity, 0),
    total: db.prepare('SELECT COALESCE(SUM(quantity), 0) AS s FROM book_stock').get().s,
    journal: db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'transfers'").get().n === 0
      ? null
      : db.prepare('SELECT COUNT(*) AS n FROM transfers').get().n
  };
}

async function check(name, fn) {
  await fn();
  passed += 1;
  console.log(`ok  ${name}`);
}

const A = 1; // Центральный, у книги 1 лежит 10
const B = 2; // Северный, у книги 1 лежит 5
const C = 3; // Южный, у книги 1 строки остатка нет

async function main() {
  // ---------- Основные сценарии из задания ----------
  const db = initDatabase(newDbFile());
  const { server, base } = await startServer(db);

  await check('внешние ключи включены для соединения', () => {
    assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
  });

  const initial = state(db);
  assert.deepEqual(initial.stock, { 1: 10, 2: 5 });

  await check('перенос 3 из A в B: 201, A=7, B=8, сумма 15, журнал +1', async () => {
    const r = await post(base, { bookId: 1, fromBranchId: A, toBranchId: B, quantity: 3 });
    assert.equal(r.status, 201);
    assert.equal(r.body.fromRemaining, 7);
    assert.equal(r.body.toTotal, 8);
    const s = state(db);
    assert.deepEqual(s.stock, { 1: 7, 2: 8 });
    assert.equal(s.sumForBook, 15);
    assert.equal(s.journal, 1);
  });

  const unchangedCases = [
    ['перенос 99 из A в B: 409', { bookId: 1, fromBranchId: A, toBranchId: B, quantity: 99 }, 409],
    ['перенос в несуществующий филиал 999: 404', { bookId: 1, fromBranchId: A, toBranchId: 999, quantity: 1 }, 404],
    ['несуществующая книга 999: 404', { bookId: 999, fromBranchId: A, toBranchId: B, quantity: 1 }, 404],
    ['несуществующий филиал-источник 999: 404', { bookId: 1, fromBranchId: 999, toBranchId: B, quantity: 1 }, 404],
    ['источник без строки остатка (Южный): 409', { bookId: 1, fromBranchId: C, toBranchId: A, quantity: 1 }, 409],
    ['одинаковый источник и получатель: 400', { bookId: 1, fromBranchId: A, toBranchId: A, quantity: 1 }, 400],
    ['quantity = 0: 400', { bookId: 1, fromBranchId: A, toBranchId: B, quantity: 0 }, 400],
    ['quantity = -2: 400', { bookId: 1, fromBranchId: A, toBranchId: B, quantity: -2 }, 400],
    ['quantity = "abc": 400', { bookId: 1, fromBranchId: A, toBranchId: B, quantity: 'abc' }, 400],
    ['quantity = "3" (строка): 400', { bookId: 1, fromBranchId: A, toBranchId: B, quantity: '3' }, 400],
    ['quantity = 2.5: 400', { bookId: 1, fromBranchId: A, toBranchId: B, quantity: 2.5 }, 400],
    ['quantity = null: 400', { bookId: 1, fromBranchId: A, toBranchId: B, quantity: null }, 400],
    ['bookId строкой: 400', { bookId: '1', fromBranchId: A, toBranchId: B, quantity: 1 }, 400],
    ['fromBranchId = 0: 400', { bookId: 1, fromBranchId: 0, toBranchId: B, quantity: 1 }, 400],
    ['пустой объект: 400', {}, 400]
  ];

  for (const [name, body, status] of unchangedCases) {
    await check(`${name}, остатки и журнал не изменились`, async () => {
      const before = state(db);
      const r = await post(base, body);
      assert.equal(r.status, status);
      assert.ok(typeof r.body.error === 'string');
      assert.deepEqual(state(db), before);
    });
  }

  await check('тело не JSON: 400, ничего не изменилось', async () => {
    const before = state(db);
    const r = await post(base, '{bad json', true);
    assert.equal(r.status, 400);
    assert.deepEqual(state(db), before);
  });

  await check('повторный запрос после ошибки: новая корректная операция работает', async () => {
    const r = await post(base, { bookId: 1, fromBranchId: A, toBranchId: B, quantity: 2 });
    assert.equal(r.status, 201);
    assert.deepEqual(state(db).stock, { 1: 5, 2: 10 });
  });

  await check('получатель без строки остатка (Южный) создаётся автоматически', async () => {
    const r = await post(base, { bookId: 1, fromBranchId: A, toBranchId: C, quantity: 5 });
    assert.equal(r.status, 201);
    assert.deepEqual(state(db).stock, { 1: 0, 2: 10, 3: 5 });
    assert.equal(state(db).sumForBook, 15);
  });

  await check('GET /api/transfers: свежие записи первыми, имена из справочников', async () => {
    const rows = await (await fetch(base + '/api/transfers')).json();
    assert.equal(rows.length, 3);
    assert.ok(rows[0].id > rows[1].id);
    assert.equal(rows[0].toBranch, 'Южный');
    assert.equal(rows[0].bookTitle, 'Война и мир');
  });

  await check('инвариант: серия из 60 случайных переносов (успешных и отклонённых)', async () => {
    const sums = (bookId) => state(db, bookId).sumForBook;
    const before = [1, 2, 3].map(sums);
    let seed = 12345;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    let okCount = 0;
    let rejected = 0;

    for (let i = 0; i < 60; i += 1) {
      const r = await post(base, {
        bookId: 1 + rnd(3),
        fromBranchId: 1 + rnd(3),
        toBranchId: 1 + rnd(3),
        quantity: 1 + rnd(8)
      });
      if (r.status === 201) okCount += 1; else rejected += 1;
      const negative = db.prepare('SELECT COUNT(*) AS n FROM book_stock WHERE quantity < 0').get().n;
      assert.equal(negative, 0);
    }

    assert.deepEqual([1, 2, 3].map(sums), before);
    assert.ok(okCount > 0 && rejected > 0);
    console.log(`    успешных ${okCount}, отклонённых ${rejected}, сумма по каждой из книг 1, 2, 3 не изменилась`);
  });

  await check('ограничения самой SQLite срабатывают при прямом SQL (в обход API)', () => {
    assert.throws(() => db.prepare('UPDATE book_stock SET quantity = -1 WHERE book_id = 1 AND branch_id = 1').run(), /CHECK constraint failed/);
    assert.throws(() => db.prepare('INSERT INTO transfers (book_id, from_branch_id, to_branch_id, quantity) VALUES (1, 1, 1, 1)').run(), /CHECK constraint failed/);
    assert.throws(() => db.prepare('INSERT INTO transfers (book_id, from_branch_id, to_branch_id, quantity) VALUES (1, 1, 2, 0)').run(), /CHECK constraint failed/);
    assert.throws(() => db.prepare("INSERT INTO book_stock (book_id, branch_id, quantity) VALUES (1, 999, 1)").run(), /FOREIGN KEY constraint failed/);
    assert.throws(() => db.prepare("INSERT INTO branches (name) VALUES ('Центральный')").run(), /UNIQUE constraint failed/);
    assert.throws(() => db.prepare('INSERT INTO branches (name) VALUES (NULL)').run(), /NOT NULL constraint failed/);
    assert.throws(() => db.prepare("INSERT INTO book_stock (book_id, branch_id, quantity) VALUES (2, 3, 'много')").run(), /CHECK constraint failed/);
  });

  await check('ЛР8 работает: поиск, фильтр, сортировка, пагинация', async () => {
    const r = await (await fetch(base + '/api/books?search=' + encodeURIComponent('вой') + '&available=true&sort=title&order=desc&page=1&limit=5')).json();
    assert.equal(r.pagination.total, 1);
    assert.equal(r.items[0].title, 'Война и мир');
    const r2 = await (await fetch(base + '/api/books?page=2&limit=5')).json();
    assert.deepEqual(r2.items.map((b) => b.id), [6, 7, 8, 9, 10]);
    const bad = await fetch(base + '/api/books?sort=nonexistent');
    assert.equal(bad.status, 400);
  });

  await check('удаление книги не ломается внешними ключами: остатки и журнал книги удаляются каскадом', async () => {
    const response = await fetch(base + '/api/books/1', { method: 'DELETE' });
    assert.equal(response.status, 204);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM book_stock WHERE book_id = 1').get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM transfers WHERE book_id = 1').get().n, 0);
  });

  await new Promise((resolve) => server.close(resolve));
  db.close();

  // ---------- Непредвиденная ошибка: 500 без внутренних сообщений, откат ----------
  {
    const db500 = initDatabase(newDbFile());
    const { server: s500, base: b500 } = await startServer(db500);
    const before = state(db500);
    db500.exec('DROP TABLE transfers'); // третий шаг транзакции теперь упадёт уже после двух изменений остатков

    const originalError = console.error;
    console.error = () => {}; // внутренняя ошибка ожидаема, не засоряем вывод
    const r = await post(b500, { bookId: 1, fromBranchId: A, toBranchId: B, quantity: 3 });
    console.error = originalError;

    await check('сбой на третьем шаге (нет таблицы журнала): 500, остатки откатились', () => {
      assert.equal(r.status, 500);
      assert.deepEqual(r.body, { error: 'Ошибка сервера' });
      assert.ok(!JSON.stringify(r.body).includes('no such table'));
      const after = state(db500);
      // журнала больше нет, поэтому сравниваем остатки
      assert.deepEqual(after.stock, before.stock);
      assert.equal(after.total, before.total);
    });

    await new Promise((resolve) => s500.close(resolve));
    db500.close();
  }

  // ---------- База занята другим писателем: 503, ничего не изменилось ----------
  {
    const file = newDbFile();
    const dbBusy = initDatabase(file, { timeout: 300 });
    const { server: sb, base: bb } = await startServer(dbBusy);
    const other = new Database(file);
    other.exec('BEGIN IMMEDIATE'); // второе соединение держит блокировку записи

    const before = state(dbBusy);
    const started = Date.now();
    const r = await post(bb, { bookId: 1, fromBranchId: A, toBranchId: B, quantity: 1 });
    const waited = Date.now() - started;

    await check('база занята другим соединением: 503 после ожидания, перенос не выполнен', () => {
      assert.equal(r.status, 503);
      assert.deepEqual(state(dbBusy), before);
      assert.ok(waited >= 250, `ожидание ${waited} мс`);
    });

    other.exec('ROLLBACK');
    other.close();

    await check('после освобождения базы тот же запрос проходит', async () => {
      const ok = await post(bb, { bookId: 1, fromBranchId: A, toBranchId: B, quantity: 1 });
      assert.equal(ok.status, 201);
    });

    await new Promise((resolve) => sb.close(resolve));
    dbBusy.close();
  }

  // ---------- Перезапуск сервера: данные сохраняются ----------
  {
    const file = newDbFile();
    const port = 3900 + Math.floor(Math.random() * 90);
    const env = { ...process.env, DB_FILE: file, PORT: String(port) };
    const url = `http://127.0.0.1:${port}`;

    const run = async () => {
      const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], { env, stdio: 'ignore' });
      for (let i = 0; i < 50; i += 1) {
        try { await fetch(url + '/api/branches'); return child; } catch { await new Promise((r) => setTimeout(r, 100)); }
      }
      child.kill();
      throw new Error('сервер не запустился');
    };
    const stop = (child) => new Promise((resolve) => { child.once('exit', resolve); child.kill(); });

    const first = await run();
    const r = await post(url, { bookId: 2, fromBranchId: A, toBranchId: B, quantity: 4 });
    assert.equal(r.status, 201);
    const stockBefore = await (await fetch(url + '/api/stock')).json();
    const journalBefore = await (await fetch(url + '/api/transfers')).json();
    await stop(first);

    const second = await run();
    const stockAfter = await (await fetch(url + '/api/stock')).json();
    const journalAfter = await (await fetch(url + '/api/transfers')).json();
    await stop(second);

    await check('перезапуск сервера: остатки и журнал сохранились (книга 2: A=6, B=9)', () => {
      assert.deepEqual(stockAfter, stockBefore);
      assert.deepEqual(journalAfter, journalBefore);
      assert.deepEqual(stockAfter.items[1].stock, { 1: 6, 2: 9 });
      assert.equal(journalAfter.length, 1);
    });
  }

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\nОК: проверок пройдено ${passed}.`);
}

main().catch((error) => {
  console.error('\nОШИБКА:', error);
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(1);
});
