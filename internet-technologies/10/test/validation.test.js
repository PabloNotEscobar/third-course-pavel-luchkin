const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isPositiveInteger, parsePositiveInt, parseBoolean, parseId, validateBook
} = require('../validation');

test('isPositiveInteger: допустимые значения', () => {
  assert.equal(isPositiveInteger(1), true);
  assert.equal(isPositiveInteger(3), true);
  assert.equal(isPositiveInteger(Number.MAX_SAFE_INTEGER), true);
});

test('isPositiveInteger: ноль, отрицательные, дроби, строки и прочее отклоняются', () => {
  for (const bad of [0, -3, 1.5, '3', null, undefined, NaN, Infinity, true, [], {}, Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(isPositiveInteger(bad), false, 'должно быть false для ' + String(bad));
  }
});

test('parsePositiveInt: значение по умолчанию, границы и мусор', () => {
  assert.equal(parsePositiveInt(undefined, 10, 50), 10);
  assert.equal(parsePositiveInt('1', 10, 50), 1);
  assert.equal(parsePositiveInt('50', 10, 50), 50);
  assert.equal(parsePositiveInt('51', 10, 50), null);
  for (const bad of ['0', '-1', '01', '1.5', '1e2', ' 2', 'abc', '', ['1', '2']]) {
    assert.equal(parsePositiveInt(bad, 10, 50), null, 'должно быть null для ' + JSON.stringify(bad));
  }
});

test('parseBoolean: true, false, отсутствие фильтра и ошибка', () => {
  assert.equal(parseBoolean('true'), true);
  assert.equal(parseBoolean('false'), false);
  assert.equal(parseBoolean(undefined), undefined);
  assert.equal(parseBoolean(''), undefined);
  for (const bad of ['maybe', 'TRUE', '1', '0', 'yes']) {
    assert.equal(parseBoolean(bad), null, 'должно быть null для ' + bad);
  }
});

test('parseId: только строка из цифр', () => {
  assert.equal(parseId('7'), 7);
  assert.equal(parseId('abc'), null);
  assert.equal(parseId('-1'), null);
  assert.equal(parseId('1.5'), null);
  assert.equal(parseId(''), null);
});

test('validateBook: корректная книга даёт пустой список ошибок', () => {
  assert.deepEqual(validateBook({ title: 'Нос', author: 'Николай Гоголь', year: 1836 }, { partial: false }), []);
});

test('validateBook: перечисляет каждую ошибку полной записи', () => {
  const details = validateBook({ title: '   ', author: 5, year: 1.5, available: 'yes' }, { partial: false });
  assert.equal(details.length, 4);
  assert.ok(details.some((d) => d.startsWith('title')));
  assert.ok(details.some((d) => d.startsWith('author')));
  assert.ok(details.some((d) => d.startsWith('year')));
  assert.ok(details.some((d) => d.startsWith('available')));
});

test('validateBook: год в будущем отклоняется, текущий год допустим', () => {
  const year = new Date().getFullYear();
  assert.deepEqual(validateBook({ title: 'a', author: 'b', year }, { partial: false }), []);
  assert.equal(validateBook({ title: 'a', author: 'b', year: year + 1 }, { partial: false }).length, 1);
});

test('validateBook: частичное обновление проверяет только присланные поля', () => {
  assert.deepEqual(validateBook({ year: 1900 }, { partial: true }), []);
  assert.equal(validateBook({ year: -1 }, { partial: true }).length, 1);
  assert.deepEqual(validateBook({}, { partial: true }), ['at least one field is required']);
});
