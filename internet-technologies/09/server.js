const path = require('node:path');
const express = require('express');
const { initDatabase } = require('./db');
const { isPositiveInteger, TransferError, createTransferTx } = require('./transfers');

const PORT = process.env.PORT || 3000;

const MAX_PAGE = 1000000;
const MAX_LIMIT = 50;
const DEFAULT_LIMIT = 10;
const MAX_SEARCH_LENGTH = 100;

// Белый список: ключ из URL -> имя столбца. Только эти имена попадают в ORDER BY.
const SORT_COLUMNS = {
  id: 'id',
  title: 'ru_key(title)',
  author: 'ru_key(author)',
  year: 'year',
  available: 'available'
};

function toBook(row) {
  return { id: row.id, title: row.title, author: row.author, year: row.year, available: row.available === 1 };
}

// Целое число из query: только строка из цифр без ведущего нуля, не больше maxValue. Иначе null.
function parsePositiveInt(raw, defaultValue, maxValue) {
  if (raw === undefined) return defaultValue;
  if (typeof raw !== 'string' || !/^[1-9]\d*$/.test(raw)) return null;

  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value > maxValue) return null;
  return value;
}

// undefined: фильтра нет, true или false: значение, null: ошибка. Boolean("false") не используется.
function parseBoolean(raw) {
  if (raw === undefined || raw === '') return undefined;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return null;
}

function validateBook(body, { partial }) {
  const details = [];
  const { title, author, year, available } = body;
  const has = (v) => v !== undefined;

  if (!partial || has(title)) {
    if (typeof title !== 'string' || title.trim() === '') details.push('title must be a non-empty string');
  }
  if (!partial || has(author)) {
    if (typeof author !== 'string' || author.trim() === '') details.push('author must be a non-empty string');
  }
  if (!partial || has(year)) {
    if (!Number.isInteger(year) || year < 0 || year > new Date().getFullYear()) {
      details.push('year must be an integer from 0 to the current year');
    }
  }
  if (has(available) && typeof available !== 'boolean') {
    details.push('available must be true or false');
  }
  if (partial && ![title, author, year, available].some(has)) {
    details.push('at least one field is required');
  }
  return details;
}

function parseId(value) {
  return /^\d+$/.test(value) ? Number(value) : null;
}

function createApp(db) {
  const transferTx = createTransferTx(db);

  const app = express();

  app.use(express.json());
  app.use(express.static(path.join(__dirname, 'public')));

  // GET /api/books?search=&available=&sort=&order=&page=&limit=
  app.get('/api/books', (req, res) => {
    const details = [];

    const page = parsePositiveInt(req.query.page, 1, MAX_PAGE);
    if (page === null) details.push(`page must be an integer from 1 to ${MAX_PAGE}`);

    const limit = parsePositiveInt(req.query.limit, DEFAULT_LIMIT, MAX_LIMIT);
    if (limit === null) details.push(`limit must be an integer from 1 to ${MAX_LIMIT}`);

    const available = parseBoolean(req.query.available);
    if (available === null) details.push('available must be true or false');

    const search = req.query.search ?? '';
    if (typeof search !== 'string') {
      details.push('search must be a single string');
    } else if (search.length > MAX_SEARCH_LENGTH) {
      details.push(`search must be at most ${MAX_SEARCH_LENGTH} characters`);
    }

    const sort = req.query.sort ?? 'id';
    if (typeof sort !== 'string' || !Object.hasOwn(SORT_COLUMNS, sort)) {
      details.push(`sort must be one of: ${Object.keys(SORT_COLUMNS).join(', ')}`);
    }

    const order = req.query.order ?? 'asc';
    if (order !== 'asc' && order !== 'desc') details.push('order must be asc or desc');

    if (details.length > 0) {
      return res.status(400).json({ error: 'Invalid query parameters', details });
    }

    // WHERE: значения всегда передаются отдельно через ?
    const where = [];
    const params = [];

    const term = search.trim();
    if (term) {
      // % _ и \ в тексте поиска ищутся буквально, поэтому экранируются
      where.push("js_lower(title) LIKE ? ESCAPE '\\'");
      params.push('%' + term.toLowerCase().replace(/[\\%_]/g, '\\$&') + '%');
    }
    if (available !== undefined) {
      where.push('available = ?');
      params.push(available ? 1 : 0);
    }
    const whereSql = where.length > 0 ? 'WHERE ' + where.join(' AND ') : '';

    // Общее число записей, подходящих под тот же WHERE
    const total = db.prepare('SELECT COUNT(*) AS total FROM books ' + whereSql).get(...params).total;

    // ORDER BY: имя столбца и направление взяты только из белого списка, id вторым ключом для устойчивого порядка
    const offset = (page - 1) * limit;
    const rows = db
      .prepare(
        'SELECT id, title, author, year, available FROM books ' +
          whereSql +
          ' ORDER BY ' + SORT_COLUMNS[sort] + ' ' + order.toUpperCase() +
          ', id ASC LIMIT ? OFFSET ?'
      )
      .all(...params, limit, offset);

    res.json({
      items: rows.map(toBook),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) }
    });
  });

  app.get('/api/books/:id', (req, res) => {
    const id = parseId(req.params.id);
    const row = id === null ? undefined : db.prepare('SELECT * FROM books WHERE id = ?').get(id);
    if (!row) {
      return res.status(404).json({ error: 'Book not found' });
    }
    res.json(toBook(row));
  });

  app.post('/api/books', (req, res) => {
    const body = req.body ?? {};
    const details = validateBook(body, { partial: false });
    if (details.length > 0) {
      return res.status(400).json({ error: 'Validation failed', details });
    }

    const info = db
      .prepare('INSERT INTO books (title, author, year, available) VALUES (?, ?, ?, ?)')
      .run(body.title.trim(), body.author.trim(), body.year, body.available === false ? 0 : 1);
    const row = db.prepare('SELECT * FROM books WHERE id = ?').get(info.lastInsertRowid);
    res.status(201).location(`/api/books/${row.id}`).json(toBook(row));
  });

  app.patch('/api/books/:id', (req, res) => {
    const id = parseId(req.params.id);
    const current = id === null ? undefined : db.prepare('SELECT * FROM books WHERE id = ?').get(id);
    if (!current) {
      return res.status(404).json({ error: 'Book not found' });
    }

    const body = req.body ?? {};
    const details = validateBook(body, { partial: true });
    if (details.length > 0) {
      return res.status(400).json({ error: 'Validation failed', details });
    }

    const next = {
      title: body.title !== undefined ? body.title.trim() : current.title,
      author: body.author !== undefined ? body.author.trim() : current.author,
      year: body.year !== undefined ? body.year : current.year,
      available: body.available !== undefined ? (body.available ? 1 : 0) : current.available
    };
    db.prepare('UPDATE books SET title = ?, author = ?, year = ?, available = ? WHERE id = ?')
      .run(next.title, next.author, next.year, next.available, id);
    res.json(toBook({ id, ...next }));
  });

  app.delete('/api/books/:id', (req, res) => {
    const id = parseId(req.params.id);
    const info = id === null ? { changes: 0 } : db.prepare('DELETE FROM books WHERE id = ?').run(id);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'Book not found' });
    }
    res.status(204).end();
  });

  // ---------- Филиалы, остатки и переносы ----------

  app.get('/api/branches', (req, res) => {
    res.json(db.prepare('SELECT id, name FROM branches ORDER BY id').all());
  });

  // Остатки: по строке на книгу, в stock ключ это id филиала. Книги без остатков тоже в списке.
  app.get('/api/stock', (req, res) => {
    const books = db.prepare('SELECT id, title FROM books ORDER BY id').all();
    const rows = db.prepare('SELECT book_id, branch_id, quantity FROM book_stock').all();
    const total = db.prepare('SELECT COALESCE(SUM(quantity), 0) AS total FROM book_stock').get().total;

    const byBook = new Map(books.map((book) => [book.id, { bookId: book.id, title: book.title, stock: {} }]));
    for (const row of rows) {
      byBook.get(row.book_id).stock[row.branch_id] = row.quantity;
    }

    res.json({ items: [...byBook.values()], total });
  });

  app.get('/api/transfers', (req, res) => {
    const rows = db.prepare(
      'SELECT t.id, t.book_id, b.title AS book_title, ' +
      't.from_branch_id, f.name AS from_branch, t.to_branch_id, d.name AS to_branch, ' +
      't.quantity, t.created_at ' +
      'FROM transfers t ' +
      'JOIN books b ON b.id = t.book_id ' +
      'JOIN branches f ON f.id = t.from_branch_id ' +
      'JOIN branches d ON d.id = t.to_branch_id ' +
      'ORDER BY t.id DESC LIMIT 50'
    ).all();

    res.json(rows.map((row) => ({
      id: row.id,
      bookId: row.book_id,
      bookTitle: row.book_title,
      fromBranchId: row.from_branch_id,
      fromBranch: row.from_branch,
      toBranchId: row.to_branch_id,
      toBranch: row.to_branch,
      quantity: row.quantity,
      createdAt: row.created_at
    })));
  });

  // Контракт: JSON {bookId, fromBranchId, toBranchId, quantity}, все четыре значения числа (не строки).
  // 201 перенос выполнен; 400 неверные параметры; 404 книга или филиал не найдены;
  // 409 в филиале-источнике нет такого остатка; 503 база занята; 500 непредвиденная ошибка.
  app.post('/api/transfers', (req, res) => {
    const { bookId, fromBranchId, toBranchId, quantity } = req.body ?? {};

    const details = [];
    if (!isPositiveInteger(bookId)) details.push('bookId должен быть положительным целым числом');
    if (!isPositiveInteger(fromBranchId)) details.push('fromBranchId должен быть положительным целым числом');
    if (!isPositiveInteger(toBranchId)) details.push('toBranchId должен быть положительным целым числом');
    if (!isPositiveInteger(quantity)) details.push('quantity должен быть положительным целым числом');
    if (details.length === 0 && fromBranchId === toBranchId) {
      details.push('Филиал-источник и филиал-получатель должны различаться');
    }
    if (details.length > 0) {
      return res.status(400).json({ error: 'Некорректные параметры', details });
    }

    try {
      // immediate: блокировка записи берётся в начале транзакции
      const result = transferTx.immediate(bookId, fromBranchId, toBranchId, quantity);
      return res.status(201).json(result);
    } catch (error) {
      if (error instanceof TransferError) {
        if (error.code === 'SOURCE_UNAVAILABLE') {
          return res.status(409).json({ error: 'В филиале-источнике недостаточно экземпляров этой книги' });
        }
        if (error.code === 'BOOK_NOT_FOUND') {
          return res.status(404).json({ error: 'Книга не найдена' });
        }
        if (error.code === 'SOURCE_BRANCH_NOT_FOUND') {
          return res.status(404).json({ error: 'Филиал-источник не найден' });
        }
        if (error.code === 'DESTINATION_NOT_FOUND') {
          return res.status(404).json({ error: 'Филиал-получатель не найден' });
        }
      }

      if (error.code === 'SQLITE_BUSY' || error.code === 'SQLITE_LOCKED') {
        return res.status(503).json({ error: 'База данных занята, повторите запрос' });
      }

      // Текст внутренней ошибки только в лог сервера, клиент его не видит
      console.error(error);
      return res.status(500).json({ error: 'Ошибка сервера' });
    }
  });

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Route not found' });
  });

  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Invalid JSON' });
    }
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

module.exports = { createApp };

if (require.main === module) {
  const db = initDatabase();
  createApp(db).listen(PORT, () => {
    console.log(`Server started on http://localhost:${PORT}`);
  });
}
