const MAX_PAGE = 1000000;
const MAX_LIMIT = 50;
const DEFAULT_LIMIT = 10;
const MAX_SEARCH_LENGTH = 100;


function isPositiveInteger(x) {
  return Number.isSafeInteger(x) && x > 0;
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


module.exports = {
  MAX_PAGE, MAX_LIMIT, DEFAULT_LIMIT, MAX_SEARCH_LENGTH,
  isPositiveInteger, parsePositiveInt, parseBoolean, parseId, validateBook
};
