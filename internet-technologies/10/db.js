const path = require('node:path');
const Database = require('better-sqlite3');
const { seed, seedInventory } = require('./seed');

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS books (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    author TEXT NOT NULL,
    year INTEGER NOT NULL,
    available INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS branches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE CHECK (length(trim(name)) > 0)
  );

  -- Сколько экземпляров книги лежит в филиале. Одна строка на пару (книга, филиал).
  CREATE TABLE IF NOT EXISTS book_stock (
    book_id INTEGER NOT NULL,
    branch_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL CHECK (typeof(quantity) = 'integer' AND quantity >= 0),
    PRIMARY KEY (book_id, branch_id),
    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE,
    FOREIGN KEY (branch_id) REFERENCES branches(id)
  );

  -- Журнал переносов. Строка добавляется в той же транзакции, что и изменение остатков.
  CREATE TABLE IF NOT EXISTS transfers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id INTEGER NOT NULL,
    from_branch_id INTEGER NOT NULL,
    to_branch_id INTEGER NOT NULL,
    quantity INTEGER NOT NULL CHECK (typeof(quantity) = 'integer' AND quantity > 0),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE CASCADE,
    FOREIGN KEY (from_branch_id) REFERENCES branches(id),
    FOREIGN KEY (to_branch_id) REFERENCES branches(id),
    CHECK (from_branch_id <> to_branch_id)
  );
`;

// Открывает базу, включает внешние ключи (до любых запросов и вне транзакции),
// создаёт таблицы и для пустой базы добавляет демонстрационные данные.
function initDatabase(file = process.env.DB_FILE || path.join(__dirname, 'data.db'), options = {}) {
  const db = new Database(file, { timeout: options.timeout ?? 2000 });
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);

  // В SQLite LIKE без учёта регистра работает только для латиницы,
  // поэтому нижний регистр считается средствами JS (кириллица тоже ищется без учёта регистра).
  db.function('js_lower', { deterministic: true }, (value) => (value === null ? null : String(value).toLowerCase()));

  // Ключ сортировки текста: без учёта регистра, ё как е.
  db.function('ru_key', { deterministic: true }, (value) => (value === null ? null : String(value).toLowerCase().replace(/ё/g, 'е')));

  // Для тестовой базы демонстрационные данные не нужны: каждый тест кладёт свои
  if (options.seed !== false) {
    if (db.prepare('SELECT COUNT(*) AS n FROM books').get().n === 0) {
      seed(db);
    }
    seedInventory(db);
  }

  return db;
}

module.exports = { initDatabase, SCHEMA };
