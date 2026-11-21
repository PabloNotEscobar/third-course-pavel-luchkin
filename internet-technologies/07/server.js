const path = require('node:path');
const express = require('express');
const Database = require('better-sqlite3');

const app = express();
const PORT = process.env.PORT || 3000;
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'data.db');

// SQLite: файл создаётся при первом запуске
const db = new Database(DB_FILE);
db.exec(`
  CREATE TABLE IF NOT EXISTS books (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    author TEXT NOT NULL,
    year INTEGER NOT NULL,
    available INTEGER NOT NULL DEFAULT 1
  )
`);

if (db.prepare('SELECT COUNT(*) AS n FROM books').get().n === 0) {
  const insert = db.prepare('INSERT INTO books (title, author, year, available) VALUES (?, ?, ?, ?)');
  const seed = [
    ['Война и мир', 'Лев Толстой', 1869, 1],
    ['Преступление и наказание', 'Фёдор Достоевский', 1866, 1],
    ['Мастер и Маргарита', 'Михаил Булгаков', 1967, 0]
  ];
  for (const row of seed) {
    insert.run(...row);
  }
}

function toBook(row) {
  return { id: row.id, title: row.title, author: row.author, year: row.year, available: row.available === 1 };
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

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/books', (req, res) => {
  const { q } = req.query;
  if (q !== undefined && typeof q !== 'string') {
    return res.status(400).json({ error: 'Parameter "q" must be a single value' });
  }
  const rows = q
    ? db.prepare("SELECT * FROM books WHERE title LIKE ? ESCAPE '\\' ORDER BY id").all(`%${q.replace(/[\\%_]/g, '\\$&')}%`)
    : db.prepare('SELECT * FROM books ORDER BY id').all();
  res.json(rows.map(toBook));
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

// PATCH меняет только переданные поля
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

app.listen(PORT, () => {
  console.log(`Server started on http://localhost:${PORT}`);
});
