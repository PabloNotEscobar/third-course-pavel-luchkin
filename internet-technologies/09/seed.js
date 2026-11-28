// Демонстрационные записи. Повторный запуск не создаёт дубли:
// книга добавляется, только если такой пары title + author ещё нет.
const BOOKS = [
  ['Война и мир', 'Лев Толстой', 1869],
  ['Анна Каренина', 'Лев Толстой', 1877],
  ['Воскресение', 'Лев Толстой', 1899],
  ['Детство', 'Лев Толстой', 1852],
  ['Преступление и наказание', 'Фёдор Достоевский', 1866],
  ['Идиот', 'Фёдор Достоевский', 1869],
  ['Братья Карамазовы', 'Фёдор Достоевский', 1880],
  ['Бесы', 'Фёдор Достоевский', 1872],
  ['Игрок', 'Фёдор Достоевский', 1866],
  ['Мастер и Маргарита', 'Михаил Булгаков', 1967],
  ['Собачье сердце', 'Михаил Булгаков', 1925],
  ['Белая гвардия', 'Михаил Булгаков', 1925],
  ['Роковые яйца', 'Михаил Булгаков', 1925],
  ['Евгений Онегин', 'Александр Пушкин', 1833],
  ['Капитанская дочка', 'Александр Пушкин', 1836],
  ['Борис Годунов', 'Александр Пушкин', 1831],
  ['Пиковая дама', 'Александр Пушкин', 1834],
  ['Мёртвые души', 'Николай Гоголь', 1842],
  ['Ревизор', 'Николай Гоголь', 1836],
  ['Шинель', 'Николай Гоголь', 1842],
  ['Нос', 'Николай Гоголь', 1836],
  ['Отцы и дети', 'Иван Тургенев', 1862],
  ['Муму', 'Иван Тургенев', 1854],
  ['Вишнёвый сад', 'Антон Чехов', 1904],
  ['Три сестры', 'Антон Чехов', 1901],
  ['Палата № 6', 'Антон Чехов', 1892],
  ['Герой нашего времени', 'Михаил Лермонтов', 1840],
  ['Мцыри', 'Михаил Лермонтов', 1839],
  ['Обломов', 'Иван Гончаров', 1859],
  ['Тихий Дон', 'Михаил Шолохов', 1940]
];

// Каждая третья книга недоступна, чтобы фильтр по available что-то отсеивал
function seed(db) {
  const exists = db.prepare('SELECT 1 FROM books WHERE title = ? AND author = ?');
  const insert = db.prepare('INSERT INTO books (title, author, year, available) VALUES (?, ?, ?, ?)');
  let added = 0;

  BOOKS.forEach(([title, author, year], index) => {
    if (!exists.get(title, author)) {
      insert.run(title, author, year, (index + 1) % 3 === 0 ? 0 : 1);
      added += 1;
    }
  });
  return added;
}

// Филиалы и остатки. Для пустой таблицы филиалов создаются три филиала,
// для каждой книги в Центральном 10 экземпляров, в Северном 5, в Южном нет строки остатка.
// Повторный запуск ничего не перезаписывает: существующие остатки не меняются.
const BRANCHES = ['Центральный', 'Северный', 'Южный'];

function seedInventory(db) {
  const insertBranch = db.prepare('INSERT OR IGNORE INTO branches (name) VALUES (?)');
  for (const name of BRANCHES) insertBranch.run(name);

  const central = db.prepare('SELECT id FROM branches WHERE name = ?').get('Центральный').id;
  const north = db.prepare('SELECT id FROM branches WHERE name = ?').get('Северный').id;
  const insertStock = db.prepare(
    'INSERT OR IGNORE INTO book_stock (book_id, branch_id, quantity) VALUES (?, ?, ?)'
  );

  const addAll = db.transaction(() => {
    let added = 0;
    for (const { id } of db.prepare('SELECT id FROM books ORDER BY id').all()) {
      // Книги, добавленные позже через интерфейс, остатков не получают
      // и в истории переносов участвовать не могут, пока остаток не появится.
      const hasStock = db.prepare('SELECT 1 FROM book_stock WHERE book_id = ?').get(id);
      if (hasStock) continue;
      added += insertStock.run(id, central, 10).changes;
      added += insertStock.run(id, north, 5).changes;
    }
    return added;
  });
  return addAll();
}

module.exports = { seed, seedInventory, BOOKS, BRANCHES };

if (require.main === module) {
  const { initDatabase } = require('./db');
  const db = initDatabase();
  const books = db.prepare('SELECT COUNT(*) AS n FROM books').get().n;
  const rows = db.prepare('SELECT COUNT(*) AS n FROM book_stock').get().n;
  console.log(`Книг: ${books}, филиалов: ${BRANCHES.length}, строк остатков: ${rows}`);
}
