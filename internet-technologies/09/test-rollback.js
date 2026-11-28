// Проверка отката транзакции. Запуск: node test-rollback.js
// Используется та же функция createTransferTx, что и в сервере, но с контролируемым исключением,
// которое бросается внутри транзакции после выполненных SQL-изменений.
// Рабочая база не затрагивается: создаётся временный файл.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { initDatabase } = require('./db');
const { createTransferTx } = require('./transfers');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rollback-'));
const db = initDatabase(path.join(dir, 'test.db'));

const BOOK = 1;
const CENTRAL = 1; // 10 экземпляров
const NORTH = 2;   // 5 экземпляров

function snapshot() {
  const stock = db.prepare('SELECT branch_id, quantity FROM book_stock WHERE book_id = ? ORDER BY branch_id').all(BOOK);
  const byBranch = Object.fromEntries(stock.map((row) => [row.branch_id, row.quantity]));
  return {
    central: byBranch[CENTRAL] ?? null,
    north: byBranch[NORTH] ?? null,
    sumForBook: stock.reduce((sum, row) => sum + row.quantity, 0),
    totalAll: db.prepare('SELECT SUM(quantity) AS s FROM book_stock').get().s,
    journalRows: db.prepare('SELECT COUNT(*) AS n FROM transfers').get().n
  };
}

function show(label, s) {
  console.log(
    `${label}: Центральный=${s.central}, Северный=${s.north}, сумма по книге=${s.sumForBook}, ` +
    `всего экземпляров=${s.totalAll}, строк в журнале=${s.journalRows}`
  );
}

const failurePoints = [
  ['afterDecrease', 'после списания (выполнен только первый UPDATE)'],
  ['afterIncrease', 'после зачисления (выполнены два изменения остатков, журнала ещё нет)'],
  ['afterLog', 'после записи в журнал (выполнены все три изменения, сбой перед COMMIT)']
];

const before = snapshot();
console.log('Перенос 3 экземпляров книги 1 из Центрального в Северный, с искусственным сбоем.\n');
show('До всех попыток', before);

for (const [hook, description] of failurePoints) {
  console.log(`\nСбой ${description}`);
  let inside = null;

  const tx = createTransferTx(db, {
    [hook]: () => {
      // Этот снимок сделан внутри транзакции в момент сбоя: изменения уже видны
      inside = snapshot();
      throw new Error('Имитация сбоя');
    }
  });

  assert.throws(() => tx(BOOK, CENTRAL, NORTH, 3), /Имитация сбоя/);
  assert.equal(db.inTransaction, false, 'транзакция должна быть закрыта');

  const after = snapshot();
  show('  внутри транзакции в момент сбоя', inside);
  show('  после отката', after);

  // Внутри транзакции изменения были, после отката их нет
  assert.notDeepEqual(inside, before, 'в момент сбоя изменения должны быть видны внутри транзакции');
  assert.deepEqual(after, before, 'после отката база должна совпадать с исходной');
}

// Следующая корректная операция после сбоя работает
console.log('\nПовторная корректная операция после сбоев (без искусственного сбоя)');
const okTx = createTransferTx(db);
const result = okTx(BOOK, CENTRAL, NORTH, 3);
const finalState = snapshot();
show('  после успешного переноса', finalState);

assert.equal(result.fromRemaining, 7);
assert.equal(result.toTotal, 8);
assert.equal(finalState.central, before.central - 3);
assert.equal(finalState.north, before.north + 3);
assert.equal(finalState.sumForBook, before.sumForBook);
assert.equal(finalState.totalAll, before.totalAll);
assert.equal(finalState.journalRows, before.journalRows + 1);

// Сбой уже после успешного коммита ничего не откатывает: откат касается только своей транзакции
const committed = snapshot();
assert.throws(() => { okTx(BOOK, CENTRAL, NORTH, 1); throw new Error('Сбой после COMMIT'); });
const afterCommitted = snapshot();
assert.equal(afterCommitted.journalRows, committed.journalRows + 1, 'закоммиченный перенос остаётся');
show('\nИсключение после COMMIT (транзакция уже закрыта)', afterCommitted);

db.close();
fs.rmSync(dir, { recursive: true, force: true });
console.log('\nОК: откат при сбое в любой из трёх точек проверен.');
