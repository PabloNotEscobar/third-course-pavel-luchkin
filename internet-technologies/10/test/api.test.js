const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createDb, startApp, addBook, addBranch, setStock, getStock, countRows
} = require('../testdb');

// Каждый тест вызывает setup() и получает собственную пустую базу и собственный сервер.
async function setup(t, options) {
  const db = createDb();
  const app = await startApp(db, options);
  t.after(() => app.close());
  return { db, ...app };
}

// Два филиала A и B и книга с остатками 10 и 5: исходные данные для тестов переноса.
function transferFixture(db) {
  const bookId = addBook(db, { title: 'Перенос' });
  const a = addBranch(db, 'A');
  const b = addBranch(db, 'B');
  setStock(db, bookId, a, 10);
  setStock(db, bookId, b, 5);
  return { bookId, a, b };
}

// ---------- Подготовка ----------

test('тестовая база находится в памяти, рабочая data.db не используется', async (t) => {
  const { db } = await setup(t);
  assert.equal(db.memory, true);
  assert.equal(countRows(db, 'books'), 0);
});

// ---------- Книги: GET, POST, PATCH, DELETE ----------

test('GET /api/books возвращает список из базы', async (t) => {
  const { db, request } = await setup(t);
  addBook(db, { title: 'Первая', year: 1900 });
  addBook(db, { title: 'Вторая', year: 1910, available: 0 });
  addBook(db, { title: 'Третья', year: 1920 });

  const res = await request('GET', '/api/books');

  assert.equal(res.status, 200);
  assert.deepEqual(res.body.items.map((b) => b.title), ['Первая', 'Вторая', 'Третья']);
  assert.deepEqual(res.body.items.map((b) => b.available), [true, false, true]);
  assert.deepEqual(res.body.pagination, { page: 1, limit: 10, total: 3, pages: 1 });
});

test('GET /api/books/:id: существующая книга 200, несуществующая и нечисловая 404', async (t) => {
  const { db, request } = await setup(t);
  const id = addBook(db, { title: 'Есть', author: 'Кто-то', year: 1999 });

  const found = await request('GET', '/api/books/' + id);
  assert.equal(found.status, 200);
  assert.deepEqual(found.body, { id, title: 'Есть', author: 'Кто-то', year: 1999, available: true });

  const missing = await request('GET', '/api/books/9999');
  assert.equal(missing.status, 404);
  assert.ok(missing.body.error);

  const notNumber = await request('GET', '/api/books/abc');
  assert.equal(notNumber.status, 404);
});

test('POST /api/books создаёт книгу: 201, Location и строка в SQLite', async (t) => {
  const { db, request } = await setup(t);

  const res = await request('POST', '/api/books', { title: '  Новая книга ', author: 'Автор Н', year: 2020 });

  assert.equal(res.status, 201);
  assert.equal(res.headers.get('location'), '/api/books/' + res.body.id);
  assert.deepEqual(res.body, { id: res.body.id, title: 'Новая книга', author: 'Автор Н', year: 2020, available: true });

  const row = db.prepare('SELECT * FROM books WHERE id = ?').get(res.body.id);
  assert.deepEqual(row, { id: res.body.id, title: 'Новая книга', author: 'Автор Н', year: 2020, available: 1 });
  assert.equal(countRows(db, 'books'), 1);
});

test('POST /api/books с неверными данными даёт 400 и ничего не записывает', async (t) => {
  const { db, request } = await setup(t);
  const year = new Date().getFullYear();
  const badBodies = [
    {},
    { title: '', author: 'А', year: 2000 },
    { title: 'Н', author: 'А' },
    { title: 'Н', author: 'А', year: '2000' },
    { title: 'Н', author: 'А', year: 1.5 },
    { title: 'Н', author: 'А', year: year + 1 },
    { title: 'Н', author: 'А', year: 2000, available: 'yes' },
    { title: 123, author: 'А', year: 2000 }
  ];

  for (const body of badBodies) {
    const res = await request('POST', '/api/books', body);
    assert.equal(res.status, 400, 'тело ' + JSON.stringify(body));
    assert.ok(res.body.error);
    assert.ok(res.body.details.length > 0);
  }
  assert.equal(countRows(db, 'books'), 0);
});

test('POST /api/books с неверным JSON даёт 400', async (t) => {
  const { db, request } = await setup(t);

  const res = await request('POST', '/api/books', '{"title": ');

  assert.equal(res.status, 400);
  assert.equal(res.body.error, 'Invalid JSON');
  assert.equal(countRows(db, 'books'), 0);
});

test('PATCH /api/books/:id меняет только присланные поля, изменение видно в SQLite', async (t) => {
  const { db, request } = await setup(t);
  const id = addBook(db, { title: 'Старое', author: 'Автор', year: 1950 });
  const other = addBook(db, { title: 'Соседняя', author: 'Другой', year: 1960 });

  const res = await request('PATCH', '/api/books/' + id, { title: 'Новое', available: false });

  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { id, title: 'Новое', author: 'Автор', year: 1950, available: false });
  assert.deepEqual(db.prepare('SELECT title, author, year, available FROM books WHERE id = ?').get(id),
    { title: 'Новое', author: 'Автор', year: 1950, available: 0 });
  // Другая книга не затронута
  assert.deepEqual(db.prepare('SELECT title, author, year, available FROM books WHERE id = ?').get(other),
    { title: 'Соседняя', author: 'Другой', year: 1960, available: 1 });
});

test('PATCH /api/books/:id: ошибки 400 и 404 оставляют данные без изменений', async (t) => {
  const { db, request } = await setup(t);
  const id = addBook(db, { title: 'Книга', author: 'Автор', year: 1950 });
  const before = db.prepare('SELECT * FROM books WHERE id = ?').get(id);

  const empty = await request('PATCH', '/api/books/' + id, {});
  assert.equal(empty.status, 400);
  const badYear = await request('PATCH', '/api/books/' + id, { title: 'Меняю', year: 'abc' });
  assert.equal(badYear.status, 400);
  const missing = await request('PATCH', '/api/books/9999', { title: 'X' });
  assert.equal(missing.status, 404);

  // Даже поле title из запроса с ошибкой в year не применилось
  assert.deepEqual(db.prepare('SELECT * FROM books WHERE id = ?').get(id), before);
});

test('DELETE /api/books/:id: 204, строка исчезла, повторное удаление 404, остатки удалены каскадом', async (t) => {
  const { db, request } = await setup(t);
  const id = addBook(db, { title: 'Удаляемая' });
  const keep = addBook(db, { title: 'Остаётся' });
  const branch = addBranch(db, 'A');
  setStock(db, id, branch, 4);
  setStock(db, keep, branch, 6);

  const res = await request('DELETE', '/api/books/' + id);

  assert.equal(res.status, 204);
  assert.equal(res.body, null);
  assert.equal(db.prepare('SELECT 1 FROM books WHERE id = ?').get(id), undefined);
  assert.equal(getStock(db, id, branch), null);
  assert.equal(getStock(db, keep, branch), 6);
  assert.equal(countRows(db, 'books'), 1);

  const again = await request('DELETE', '/api/books/' + id);
  assert.equal(again.status, 404);
});

test('сценарий POST, GET, PATCH, DELETE одной книги', async (t) => {
  const { db, request } = await setup(t);

  const created = await request('POST', '/api/books', { title: 'Сценарий', author: 'Автор', year: 2001 });
  assert.equal(created.status, 201);
  const url = '/api/books/' + created.body.id;

  const read = await request('GET', url);
  assert.equal(read.status, 200);
  assert.equal(read.body.title, 'Сценарий');

  const patched = await request('PATCH', url, { year: 2002 });
  assert.equal(patched.status, 200);
  assert.equal((await request('GET', url)).body.year, 2002);
  assert.equal(db.prepare('SELECT year FROM books WHERE id = ?').get(created.body.id).year, 2002);

  assert.equal((await request('DELETE', url)).status, 204);
  assert.equal((await request('GET', url)).status, 404);
  assert.equal(countRows(db, 'books'), 0);
});

// ---------- Фильтрация, сортировка, пагинация ----------

test('фильтрация: поиск без учёта регистра (включая кириллицу), available и их сочетание', async (t) => {
  const { db, request } = await setup(t);
  addBook(db, { title: 'Война и мир', author: 'Лев Толстой', available: 1 });
  addBook(db, { title: 'Анна Каренина', author: 'Лев Толстой', available: 0 });
  addBook(db, { title: 'Идиот', author: 'Фёдор Достоевский', available: 1 });
  addBook(db, { title: '100% чистый', author: 'Спецсимволы', available: 1 });

  const byAuthor = await request('GET', '/api/books?search=' + encodeURIComponent('ТОЛСТОЙ'));
  assert.equal(byAuthor.status, 200);
  // Поиск идёт по названию, поэтому по фамилии автора ничего нет
  assert.equal(byAuthor.body.pagination.total, 0);

  const byTitle = await request('GET', '/api/books?search=' + encodeURIComponent('ВОЙНА'));
  assert.deepEqual(byTitle.body.items.map((b) => b.title), ['Война и мир']);

  const free = await request('GET', '/api/books?available=false');
  assert.deepEqual(free.body.items.map((b) => b.title), ['Анна Каренина']);
  assert.equal(free.body.pagination.total, 1);

  const both = await request('GET', '/api/books?available=true&search=' + encodeURIComponent('и'));
  assert.deepEqual(both.body.items.map((b) => b.title), ['Война и мир', 'Идиот', '100% чистый']);

  // Символ % в поиске ищется буквально, а не как шаблон
  const percent = await request('GET', '/api/books?search=' + encodeURIComponent('100%'));
  assert.deepEqual(percent.body.items.map((b) => b.title), ['100% чистый']);
  const onlyPercent = await request('GET', '/api/books?search=' + encodeURIComponent('%'));
  assert.equal(onlyPercent.body.pagination.total, 1);
});

test('сортировка: по названию и году в обоих направлениях, ё как е: Ёлка раньше Ель, ничья по id', async (t) => {
  const { db, request } = await setup(t);
  addBook(db, { title: 'Ёлка', year: 1990 });
  addBook(db, { title: 'Берёза', year: 1980 });
  addBook(db, { title: 'Ель', year: 1980 });
  addBook(db, { title: 'арка', year: 2000 });

  const titles = async (query) =>
    (await request('GET', '/api/books?' + query)).body.items.map((b) => b.title);

  assert.deepEqual(await titles('sort=title&order=asc'), ['арка', 'Берёза', 'Ёлка', 'Ель']);
  assert.deepEqual(await titles('sort=title&order=desc'), ['Ель', 'Ёлка', 'Берёза', 'арка']);
  assert.deepEqual(await titles('sort=year&order=asc'), ['Берёза', 'Ель', 'Ёлка', 'арка']);
  assert.deepEqual(await titles('sort=year&order=desc'), ['арка', 'Ёлка', 'Берёза', 'Ель']);
});

test('пагинация: 12 книг, 6 недоступных, available=false&page=2&limit=3', async (t) => {
  const { db, request } = await setup(t);
  for (let i = 1; i <= 12; i += 1) {
    addBook(db, { title: 'Книга ' + i, available: i % 2 === 0 ? 0 : 1 });
  }

  const page1 = await request('GET', '/api/books?available=false&page=1&limit=3');
  const page2 = await request('GET', '/api/books?available=false&page=2&limit=3');

  assert.equal(page2.status, 200);
  assert.equal(page2.body.items.length, 3);
  assert.deepEqual(page2.body.pagination, { page: 2, limit: 3, total: 6, pages: 2 });
  assert.ok(page2.body.items.every((b) => b.available === false));
  assert.deepEqual(page1.body.items.map((b) => b.id), [2, 4, 6]);
  assert.deepEqual(page2.body.items.map((b) => b.id), [8, 10, 12]);

  const ids1 = new Set(page1.body.items.map((b) => b.id));
  assert.ok(page2.body.items.every((b) => !ids1.has(b.id)), 'страницы не должны пересекаться');

  // Страница за последней: пустой список, но total и pages прежние
  const beyond = await request('GET', '/api/books?available=false&page=3&limit=3');
  assert.equal(beyond.status, 200);
  assert.deepEqual(beyond.body.items, []);
  assert.equal(beyond.body.pagination.total, 6);

  // Пустая база: total 0, pages 0
  const none = await request('GET', '/api/books?search=' + encodeURIComponent('нет такой'));
  assert.deepEqual(none.body.pagination, { page: 1, limit: 10, total: 0, pages: 0 });
});

test('неверные query-параметры дают 400 и не доходят до SQL', async (t) => {
  const { db, request } = await setup(t);
  addBook(db, { title: 'Одна' });
  const badQueries = [
    'page=0', 'page=-1', 'page=abc', 'page=1.5', 'page=2000000',
    'limit=0', 'limit=99999', 'limit=abc',
    'sort=unknown', 'sort=' + encodeURIComponent('title; DROP TABLE books'),
    'order=up', 'available=maybe', 'available=1',
    'search=' + 'x'.repeat(101),
    'page=1&page=2'
  ];

  for (const query of badQueries) {
    const res = await request('GET', '/api/books?' + query);
    assert.equal(res.status, 400, 'запрос ?' + query.slice(0, 40));
    assert.ok(res.body.error);
    assert.ok(Array.isArray(res.body.details) && res.body.details.length > 0);
  }
  // Таблица на месте
  assert.equal(countRows(db, 'books'), 1);
});

// ---------- Перенос между филиалами ----------

test('успешный перенос: 201, остатки 10 и 5 стали 7 и 8, в журнале одна запись', async (t) => {
  const { db, request } = await setup(t);
  const { bookId, a, b } = transferFixture(db);
  const totalBefore = db.prepare('SELECT SUM(quantity) AS s FROM book_stock').get().s;

  const res = await request('POST', '/api/transfers', { bookId, fromBranchId: a, toBranchId: b, quantity: 3 });

  assert.equal(res.status, 201);
  assert.equal(res.body.fromRemaining, 7);
  assert.equal(res.body.toTotal, 8);
  // Значения прочитаны из SQLite, а не взяты из ответа
  assert.equal(getStock(db, bookId, a), 7);
  assert.equal(getStock(db, bookId, b), 8);
  assert.equal(db.prepare('SELECT SUM(quantity) AS s FROM book_stock').get().s, totalBefore);
  assert.equal(countRows(db, 'transfers'), 1);
  const log = db.prepare('SELECT book_id, from_branch_id, to_branch_id, quantity FROM transfers').get();
  assert.deepEqual(log, { book_id: bookId, from_branch_id: a, to_branch_id: b, quantity: 3 });
  assert.equal(res.body.id, db.prepare('SELECT id FROM transfers').get().id);
});

test('перенос в филиал без строки остатка создаёт её; переносится весь остаток до нуля', async (t) => {
  const { db, request } = await setup(t);
  const bookId = addBook(db, { title: 'Ноль' });
  const a = addBranch(db, 'A');
  const c = addBranch(db, 'C');
  setStock(db, bookId, a, 4);
  assert.equal(getStock(db, bookId, c), null);

  const res = await request('POST', '/api/transfers', { bookId, fromBranchId: a, toBranchId: c, quantity: 4 });

  assert.equal(res.status, 201);
  assert.equal(getStock(db, bookId, a), 0);
  assert.equal(getStock(db, bookId, c), 4);
  assert.equal(countRows(db, 'transfers'), 1);
});

test('перенос больше остатка: 409, остатки 10 и 5 и журнал не изменились', async (t) => {
  const { db, request } = await setup(t);
  const { bookId, a, b } = transferFixture(db);

  const res = await request('POST', '/api/transfers', { bookId, fromBranchId: a, toBranchId: b, quantity: 99 });

  assert.equal(res.status, 409);
  assert.ok(res.body.error);
  assert.equal(getStock(db, bookId, a), 10);
  assert.equal(getStock(db, bookId, b), 5);
  assert.equal(countRows(db, 'transfers'), 0);
});

test('перенос с неверными параметрами: 400 и данные не изменились', async (t) => {
  const { db, request } = await setup(t);
  const { bookId, a, b } = transferFixture(db);
  const ok = { bookId, fromBranchId: a, toBranchId: b, quantity: 3 };
  const badBodies = [
    { ...ok, quantity: 0 },
    { ...ok, quantity: -3 },
    { ...ok, quantity: 1.5 },
    { ...ok, quantity: '3' },
    { ...ok, bookId: undefined },
    { ...ok, fromBranchId: undefined },
    { ...ok, toBranchId: a },
    {}
  ];

  for (const body of badBodies) {
    const res = await request('POST', '/api/transfers', body);
    assert.equal(res.status, 400, 'тело ' + JSON.stringify(body));
    assert.ok(res.body.details.length > 0);
  }
  assert.equal(getStock(db, bookId, a), 10);
  assert.equal(getStock(db, bookId, b), 5);
  assert.equal(countRows(db, 'transfers'), 0);
});

test('перенос несуществующей книги или филиала-источника: 404 и данные не изменились', async (t) => {
  const { db, request } = await setup(t);
  const { bookId, a, b } = transferFixture(db);

  const noBook = await request('POST', '/api/transfers', { bookId: 999, fromBranchId: a, toBranchId: b, quantity: 1 });
  assert.equal(noBook.status, 404);
  const noSource = await request('POST', '/api/transfers', { bookId, fromBranchId: 999, toBranchId: b, quantity: 1 });
  assert.equal(noSource.status, 404);

  assert.equal(getStock(db, bookId, a), 10);
  assert.equal(getStock(db, bookId, b), 5);
  assert.equal(countRows(db, 'transfers'), 0);
});

// ---------- Rollback реальной транзакции переноса ----------

test('rollback: филиала-получателя нет, FOREIGN KEY падает после списания, списание откатывается', async (t) => {
  // Хук наблюдает за базой внутри транзакции и доказывает, что списание уже выполнено к моменту сбоя.
  const seenInside = {};
  let holder;
  const { db, request } = await setup(t, {
    transferHooks: {
      afterDecrease: () => { seenInside.afterDecrease = getStock(holder.db, holder.bookId, holder.a); }
    }
  });
  const fixture = transferFixture(db);
  holder = { db, ...fixture };

  const res = await request('POST', '/api/transfers',
    { bookId: fixture.bookId, fromBranchId: fixture.a, toBranchId: 999, quantity: 3 });

  assert.equal(seenInside.afterDecrease, 7, 'внутри транзакции списание уже было видно');
  assert.equal(res.status, 404);
  assert.equal(getStock(db, fixture.bookId, fixture.a), 10, 'после ответа остаток источника снова 10');
  assert.equal(getStock(db, fixture.bookId, fixture.b), 5);
  assert.equal(getStock(db, fixture.bookId, 999), null);
  assert.equal(countRows(db, 'transfers'), 0);
  assert.equal(countRows(db, 'book_stock'), 2);
});

test('rollback: сбой после записи в журнал откатывает списание, зачисление и журнал', async (t) => {
  const seenInside = {};
  let holder;
  const { db, request } = await setup(t, {
    transferHooks: {
      afterLog: () => {
        seenInside.a = getStock(holder.db, holder.bookId, holder.a);
        seenInside.b = getStock(holder.db, holder.bookId, holder.b);
        seenInside.journal = countRows(holder.db, 'transfers');
        throw new Error('test failure after log');
      }
    }
  });
  const fixture = transferFixture(db);
  holder = { db, ...fixture };
  // Сообщение об ошибке пишется в console.error сервера, на время теста его не показываем
  t.mock.method(console, 'error', () => {});

  const res = await request('POST', '/api/transfers',
    { bookId: fixture.bookId, fromBranchId: fixture.a, toBranchId: fixture.b, quantity: 3 });

  // Все три изменения действительно были сделаны внутри транзакции
  assert.deepEqual(seenInside, { a: 7, b: 8, journal: 1 });
  // Клиент получил 500 без внутреннего текста ошибки
  assert.equal(res.status, 500);
  assert.equal(res.body.error, 'Ошибка сервера');
  assert.ok(!JSON.stringify(res.body).includes('test failure'));
  // В базе нет ни одного из трёх изменений
  assert.equal(getStock(db, fixture.bookId, fixture.a), 10);
  assert.equal(getStock(db, fixture.bookId, fixture.b), 5);
  assert.equal(countRows(db, 'transfers'), 0);
  // Сервер и база после сбоя продолжают отвечать
  const stock = await request('GET', '/api/stock');
  assert.equal(stock.status, 200);
  assert.equal(stock.body.total, 15);
});

test('rollback: сбой после зачисления не оставляет частичного результата', async (t) => {
  const { db, request } = await setup(t, {
    transferHooks: { afterIncrease: () => { throw new Error('test failure after increase'); } }
  });
  const holder = transferFixture(db);
  t.mock.method(console, 'error', () => {});

  const res = await request('POST', '/api/transfers',
    { bookId: holder.bookId, fromBranchId: holder.a, toBranchId: holder.b, quantity: 10 });

  assert.equal(res.status, 500);
  assert.equal(getStock(db, holder.bookId, holder.a), 10);
  assert.equal(getStock(db, holder.bookId, holder.b), 5);
  assert.equal(countRows(db, 'transfers'), 0);
});

test('после успешного переноса GET /api/stock и GET /api/transfers показывают новые данные', async (t) => {
  const { db, request } = await setup(t);
  const { bookId, a, b } = transferFixture(db);

  await request('POST', '/api/transfers', { bookId, fromBranchId: a, toBranchId: b, quantity: 2 });
  const stock = await request('GET', '/api/stock');
  const journal = await request('GET', '/api/transfers');

  assert.equal(stock.status, 200);
  assert.deepEqual(stock.body.items, [{ bookId, title: 'Перенос', stock: { [a]: 8, [b]: 7 } }]);
  assert.equal(stock.body.total, 15);
  assert.equal(journal.status, 200);
  assert.equal(journal.body.length, 1);
  assert.equal(journal.body[0].quantity, 2);
  assert.equal(journal.body[0].fromBranch, 'A');
  assert.equal(journal.body[0].toBranch, 'B');
});

test('неизвестный маршрут /api/... даёт 404 в формате JSON', async (t) => {
  const { request } = await setup(t);
  const res = await request('GET', '/api/nothing');
  assert.equal(res.status, 404);
  assert.equal(res.body.error, 'Route not found');
});
