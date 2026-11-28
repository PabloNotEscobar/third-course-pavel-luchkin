// Общие помощники для тестов. Файл лежит в корне, а не в test/, чтобы node --test не принимал его за тест.
const { once } = require('node:events');
const { initDatabase } = require('./db');
const { createApp } = require('./app');

// Новая пустая база в памяти с той же схемой, что и рабочая. Рабочая data.db не открывается.
function createDb() {
  return initDatabase(':memory:', { seed: false });
}

// Поднимает настоящий HTTP-сервер на свободном порту (listen(0)) и возвращает адрес.
// close() останавливает сервер и закрывает базу; её вызывают через t.after().
async function startApp(db, options) {
  const server = createApp(db, options).listen(0);
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;

  async function request(method, path, body) {
    const init = { method, headers: {} };
    if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = typeof body === 'string' ? body : JSON.stringify(body);
    }
    const response = await fetch(base + path, init);
    const text = await response.text();
    return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : null };
  }

  async function close() {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    db.close();
  }

  return { base, request, close };
}

// Данные тестов добавляются прямыми SQL-запросами, а не через API, чтобы проверка API не зависела от самого API.
function addBook(db, { title, author = 'Автор', year = 2000, available = 1 }) {
  return Number(db.prepare('INSERT INTO books (title, author, year, available) VALUES (?, ?, ?, ?)')
    .run(title, author, year, available).lastInsertRowid);
}

function addBranch(db, name) {
  return Number(db.prepare('INSERT INTO branches (name) VALUES (?)').run(name).lastInsertRowid);
}

function setStock(db, bookId, branchId, quantity) {
  db.prepare('INSERT INTO book_stock (book_id, branch_id, quantity) VALUES (?, ?, ?)').run(bookId, branchId, quantity);
}

function getStock(db, bookId, branchId) {
  const row = db.prepare('SELECT quantity FROM book_stock WHERE book_id = ? AND branch_id = ?').get(bookId, branchId);
  return row ? row.quantity : null;
}

function countRows(db, table) {
  return db.prepare('SELECT COUNT(*) AS n FROM ' + table).get().n;
}

module.exports = { createDb, startApp, addBook, addBranch, setStock, getStock, countRows };
