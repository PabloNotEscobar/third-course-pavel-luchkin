// Бизнес-операция: перенос экземпляров книги из одного филиала в другой.
// Это три связанных SQL-изменения, которые должны выполниться вместе или не выполниться вовсе:
//   1. уменьшить остаток книги в филиале-источнике;
//   2. увеличить остаток этой книги в филиале-получателе;
//   3. записать перенос в журнал transfers.

function isPositiveInteger(x) {
  return Number.isSafeInteger(x) && x > 0;
}

// Ошибки бизнес-логики. По code маршрут выбирает HTTP-статус.
class TransferError extends Error {
  constructor(code) {
    super(code);
    this.name = 'TransferError';
    this.code = code;
  }
}

// hooks нужны только тестовому скрипту test-rollback.js: он подставляет функцию, которая бросает исключение
// в нужной точке внутри транзакции. Сервер hooks не передаёт, в рабочем API сбоя нет.
function createTransferTx(db, hooks = {}) {
  // Условие quantity >= ? стоит прямо в UPDATE: проверка остатка и списание это одна операция.
  const decrease = db.prepare(
    'UPDATE book_stock SET quantity = quantity - ? ' +
    'WHERE book_id = ? AND branch_id = ? AND quantity >= ?'
  );

  // Если у получателя ещё нет строки остатка этой книги, она создаётся; иначе остаток увеличивается.
  const increase = db.prepare(
    'INSERT INTO book_stock (book_id, branch_id, quantity) VALUES (?, ?, ?) ' +
    'ON CONFLICT (book_id, branch_id) DO UPDATE SET quantity = quantity + excluded.quantity'
  );

  const saveTransfer = db.prepare(
    'INSERT INTO transfers (book_id, from_branch_id, to_branch_id, quantity) VALUES (?, ?, ?, ?)'
  );

  const bookExists = db.prepare('SELECT 1 FROM books WHERE id = ?');
  const branchExists = db.prepare('SELECT 1 FROM branches WHERE id = ?');
  const readStock = db.prepare('SELECT quantity FROM book_stock WHERE book_id = ? AND branch_id = ?');
  const readTransfer = db.prepare('SELECT created_at FROM transfers WHERE id = ?');

  return db.transaction((bookId, fromId, toId, quantity) => {
    // Шаг 1: списание
    const source = decrease.run(quantity, bookId, fromId, quantity);

    if (source.changes !== 1) {
      // Ничего не изменилось. Выясняем причину, чтобы вернуть правильный код.
      if (!bookExists.get(bookId)) throw new TransferError('BOOK_NOT_FOUND');
      if (!branchExists.get(fromId)) throw new TransferError('SOURCE_BRANCH_NOT_FOUND');
      throw new TransferError('SOURCE_UNAVAILABLE');
    }

    if (hooks.afterDecrease) hooks.afterDecrease();

    // Шаг 2: зачисление. Если филиала-получателя нет, FOREIGN KEY отклонит вставку
    // уже после выполненного списания, и исключение откатит всю транзакцию.
    try {
      increase.run(bookId, toId, quantity);
    } catch (error) {
      if (error.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
        throw new TransferError('DESTINATION_NOT_FOUND');
      }
      throw error;
    }

    if (hooks.afterIncrease) hooks.afterIncrease();

    // Шаг 3: журнал
    const log = saveTransfer.run(bookId, fromId, toId, quantity);
    const id = Number(log.lastInsertRowid);

    if (hooks.afterLog) hooks.afterLog();

    return {
      id,
      bookId,
      fromBranchId: fromId,
      toBranchId: toId,
      quantity,
      fromRemaining: readStock.get(bookId, fromId).quantity,
      toTotal: readStock.get(bookId, toId).quantity,
      createdAt: readTransfer.get(id).created_at
    };
  });
}

module.exports = { isPositiveInteger, TransferError, createTransferTx };
