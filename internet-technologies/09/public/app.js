// Параметры запроса: именно они уходят на сервер. Фильтрация, сортировка и пагинация выполняются в SQL.
const DEFAULT_FILTERS = {
  search: '',
  available: '',
  sort: 'id',
  order: 'asc',
  page: 1,
  limit: 5
};

let filters = { ...DEFAULT_FILTERS };
let books = [];                                   // текущая страница
let pagination = { page: 1, limit: 5, total: 0, pages: 0 };
let loading = false;
let requestCounter = 0;                           // чтобы устаревший ответ не затёр свежий
let searchTimer = null;

const form = document.querySelector('#book-form');
const titleInput = document.querySelector('#book-title');
const authorInput = document.querySelector('#book-author');
const yearInput = document.querySelector('#book-year');
const listElement = document.querySelector('#book-list');
const messageElement = document.querySelector('#message');
const statusElement = document.querySelector('#status');
const searchInput = document.querySelector('#search');
const availableSelect = document.querySelector('#available-filter');
const sortSelect = document.querySelector('#sort');
const orderSelect = document.querySelector('#order');
const limitSelect = document.querySelector('#limit');
const resetButton = document.querySelector('#reset');
const prevButton = document.querySelector('#prev');
const nextButton = document.querySelector('#next');
const pageInfo = document.querySelector('#page-info');

function showMessage(text, kind) {
  messageElement.textContent = text;
  messageElement.className = kind || '';
}

// Обёртка над fetch: проверяет статус, достаёт текст ошибки, понимает 204 без тела
async function request(url, options = {}) {
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new Error('Сервер недоступен. Проверьте, что он запущен');
  }

  if (!response.ok) {
    let message = 'HTTP ' + response.status;
    try {
      const data = await response.json();
      message = data.error || message;
      if (Array.isArray(data.details) && data.details.length > 0) {
        message += ': ' + data.details.join('; ');
      }
    } catch {
      // Ответ с ошибкой мог не содержать JSON
    }
    throw new Error(message);
  }

  if (response.status === 204) {
    return null;
  }
  return response.json();
}

// URLSearchParams сам кодирует пробелы и кириллицу
function makeBooksUrl() {
  const params = new URLSearchParams({
    sort: filters.sort,
    order: filters.order,
    page: String(filters.page),
    limit: String(filters.limit)
  });

  if (filters.search.trim() !== '') {
    params.set('search', filters.search.trim());
  }
  if (filters.available !== '') {
    params.set('available', filters.available);
  }
  return '/api/books?' + params.toString();
}

function hasActiveFilters() {
  return filters.search.trim() !== '' || filters.available !== '';
}

function render() {
  listElement.replaceChildren();

  if (books.length === 0 && !loading) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = hasActiveFilters() ? 'Ничего не найдено' : 'Список пуст';
    listElement.append(li);
  }

  for (const book of books) {
    const li = document.createElement('li');
    li.className = book.available ? '' : 'unavailable';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = book.available;
    checkbox.title = 'Книга доступна';
    checkbox.addEventListener('change', () => toggleAvailable(book.id, checkbox.checked));

    const info = document.createElement('div');
    info.className = 'info';
    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = book.title;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `${book.author}, ${book.year}, id ${book.id}`;
    info.append(title, meta);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Удалить';
    remove.addEventListener('click', () => removeBook(book));

    li.append(checkbox, info, remove);
    listElement.append(li);
  }

  if (pagination.pages === 0) {
    pageInfo.textContent = 'Страниц нет';
  } else {
    pageInfo.textContent = `Страница ${pagination.page} из ${pagination.pages}, найдено ${pagination.total}`;
  }
  prevButton.disabled = loading || pagination.pages === 0 || pagination.page <= 1;
  nextButton.disabled = loading || pagination.pages === 0 || pagination.page >= pagination.pages;
  resetButton.disabled = loading;
}

async function refreshBooks() {
  const myRequest = ++requestCounter;
  loading = true;
  statusElement.textContent = 'Загрузка...';
  render();

  try {
    const result = await request(makeBooksUrl());
    if (myRequest !== requestCounter) {
      return false; // пока шёл этот запрос, отправлен более новый
    }

    // Текущая страница могла перестать существовать (например, удалили последнюю запись страницы)
    const lastPage = Math.max(result.pagination.pages, 1);
    if (filters.page > lastPage) {
      filters.page = lastPage;
      return refreshBooks();
    }

    books = result.items;
    pagination = result.pagination;
    statusElement.textContent = `Данные загружены, на странице записей: ${books.length}`;
    return true;
  } catch (error) {
    if (myRequest !== requestCounter) {
      return false;
    }
    books = [];
    statusElement.textContent = 'Ошибка запроса';
    showMessage(error.message, 'error');
    return false;
  } finally {
    if (myRequest === requestCounter) {
      loading = false;
      render();
    }
  }
}

// Любое изменение поиска, фильтра, сортировки или размера страницы возвращает на страницу 1
async function changeFilters(changes) {
  filters = { ...filters, ...changes, page: 1 };
  showMessage('');
  await refreshBooks();
}

async function toggleAvailable(id, available) {
  try {
    await request('/api/books/' + id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ available })
    });
    showMessage('Запись изменена', 'ok');
  } catch (error) {
    showMessage(error.message, 'error');
  }
  await refreshBooks();
}

async function removeBook(book) {
  if (!confirm(`Удалить книгу "${book.title}"?`)) {
    return;
  }
  try {
    await request('/api/books/' + book.id, { method: 'DELETE' });
    showMessage('Запись удалена', 'ok');
  } catch (error) {
    showMessage(error.message, 'error');
  }
  await Promise.all([refreshBooks(), refreshTransferData()]);
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();

  const title = titleInput.value.trim();
  const author = authorInput.value.trim();
  const yearText = yearInput.value.trim();

  if (!title || !author || !yearText) {
    showMessage('Заполните название, автора и год', 'error');
    return;
  }

  try {
    await request('/api/books', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, author, year: Number(yearText) })
    });
    titleInput.value = '';
    authorInput.value = '';
    yearInput.value = '';
    showMessage('Запись добавлена', 'ok');
  } catch (error) {
    showMessage(error.message, 'error');
    return;
  }
  await Promise.all([refreshBooks(), refreshTransferData()]);
});

// Поиск: запрос уходит после небольшой паузы в наборе, а не на каждый символ
searchInput.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => changeFilters({ search: searchInput.value }), 300);
});
searchInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    clearTimeout(searchTimer);
    changeFilters({ search: searchInput.value });
  }
});

availableSelect.addEventListener('change', () => changeFilters({ available: availableSelect.value }));
sortSelect.addEventListener('change', () => changeFilters({ sort: sortSelect.value }));
orderSelect.addEventListener('change', () => changeFilters({ order: orderSelect.value }));
limitSelect.addEventListener('change', () => changeFilters({ limit: Number(limitSelect.value) }));

resetButton.addEventListener('click', () => {
  clearTimeout(searchTimer);
  searchInput.value = '';
  availableSelect.value = '';
  sortSelect.value = DEFAULT_FILTERS.sort;
  orderSelect.value = DEFAULT_FILTERS.order;
  limitSelect.value = String(DEFAULT_FILTERS.limit);
  filters = { ...DEFAULT_FILTERS };
  showMessage('');
  refreshBooks();
});

prevButton.addEventListener('click', async () => {
  if (filters.page <= 1) return;
  filters.page -= 1;
  await refreshBooks();
});

nextButton.addEventListener('click', async () => {
  if (filters.page >= pagination.pages) return;
  filters.page += 1;
  await refreshBooks();
});


// ---------- Переносы экземпляров между филиалами ----------
// Остатки и журнал хранятся в SQLite. Страница после каждой операции заново читает их с сервера
// и ничего не пересчитывает у себя.

let branches = [];
let stockItems = [];
let stockTotal = 0;
let transfers = [];
let transferBusy = false;

const transferForm = document.querySelector('#transfer-form');
const transferBook = document.querySelector('#transfer-book');
const transferFrom = document.querySelector('#transfer-from');
const transferTo = document.querySelector('#transfer-to');
const transferQuantity = document.querySelector('#transfer-quantity');
const transferSubmit = document.querySelector('#transfer-submit');
const transferMessage = document.querySelector('#transfer-message');
const stockSummary = document.querySelector('#stock-summary');
const stockTable = document.querySelector('#stock-table');
const transferLog = document.querySelector('#transfer-log');

function showTransferMessage(text, kind) {
  transferMessage.textContent = text;
  transferMessage.className = kind || '';
}

// Заполняет select, сохраняя выбранное значение, если оно ещё существует
function fillSelect(select, options) {
  const previous = select.value;
  select.replaceChildren();
  for (const { value, label } of options) {
    const option = document.createElement('option');
    option.value = String(value);
    option.textContent = label;
    select.append(option);
  }
  if (options.some((o) => String(o.value) === previous)) {
    select.value = previous;
  }
}

function renderTransferData() {
  fillSelect(transferBook, stockItems.map((item) => ({ value: item.bookId, label: `${item.title} (id ${item.bookId})` })));
  fillSelect(transferFrom, branches.map((b) => ({ value: b.id, label: 'Из: ' + b.name })));
  fillSelect(transferTo, branches.map((b) => ({ value: b.id, label: 'В: ' + b.name })));
  if (transferTo.value === transferFrom.value && branches.length > 1) {
    transferTo.value = String(branches.find((b) => String(b.id) !== transferFrom.value).id);
  }

  stockSummary.textContent = `Всего экземпляров во всех филиалах: ${stockTotal}. При переносе эта сумма не меняется.`;

  const head = document.createElement('tr');
  for (const label of ['Книга', ...branches.map((b) => b.name), 'Всего']) {
    const th = document.createElement('th');
    th.textContent = label;
    head.append(th);
  }
  stockTable.tHead.replaceChildren(head);

  const rows = stockItems.map((item) => {
    const tr = document.createElement('tr');
    tr.dataset.bookId = String(item.bookId);
    if (String(item.bookId) === transferBook.value) tr.className = 'selected';

    const cells = [item.title];
    let sum = 0;
    for (const b of branches) {
      const quantity = item.stock[b.id] ?? 0;
      sum += quantity;
      cells.push(quantity);
    }
    cells.push(sum);

    for (const value of cells) {
      const td = document.createElement('td');
      td.textContent = value;
      tr.append(td);
    }
    return tr;
  });
  stockTable.tBodies[0].replaceChildren(...rows);

  transferLog.replaceChildren();
  if (transfers.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'Переносов пока не было';
    transferLog.append(li);
  }
  for (const t of transfers) {
    const li = document.createElement('li');
    li.textContent =
      `#${t.id}: "${t.bookTitle}", ${t.quantity} шт., ${t.fromBranch} в ${t.toBranch}, ${t.createdAt} (UTC)`;
    transferLog.append(li);
  }

  transferSubmit.disabled = transferBusy || stockItems.length === 0 || branches.length < 2;
}

async function refreshTransferData() {
  try {
    const [branchList, stock, log] = await Promise.all([
      request('/api/branches'),
      request('/api/stock'),
      request('/api/transfers')
    ]);
    branches = branchList;
    stockItems = stock.items;
    stockTotal = stock.total;
    transfers = log;
  } catch (error) {
    renderTransferData();
    return 'Не удалось обновить остатки: ' + error.message;
  }
  renderTransferData();
  return null;
}

transferBook.addEventListener('change', renderTransferData);

transferForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (transferBusy) return;

  // Проверка в браузере нужна только для удобства: запрос можно отправить и в обход страницы,
  // поэтому те же правила повторяет сервер, а целостность данных дополнительно держит SQLite.
  const bookId = Number(transferBook.value);
  const fromBranchId = Number(transferFrom.value);
  const toBranchId = Number(transferTo.value);
  const quantityText = transferQuantity.value.trim();
  const quantity = Number(quantityText);

  if (quantityText === '' || !Number.isInteger(quantity) || quantity < 1) {
    showTransferMessage('Количество должно быть целым числом не меньше 1', 'error');
    return;
  }
  if (fromBranchId === toBranchId) {
    showTransferMessage('Выберите разные филиалы', 'error');
    return;
  }

  transferBusy = true;
  transferSubmit.disabled = true;
  showTransferMessage('Выполняется перенос...', '');

  let outcome;
  try {
    const result = await request('/api/transfers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookId, fromBranchId, toBranchId, quantity })
    });
    transferQuantity.value = '';
    outcome = {
      kind: 'ok',
      text: `Перенос выполнен (запись журнала #${result.id}). В филиале-источнике осталось ${result.fromRemaining}, ` +
        `в филиале-получателе стало ${result.toTotal}.`
    };
  } catch (error) {
    outcome = { kind: 'error', text: error.message };
  }

  // И после успеха, и после ошибки страница сначала заново читает остатки и журнал из базы,
  // и только потом показывает сообщение
  transferBusy = false;
  const refreshError = await refreshTransferData();
  showTransferMessage(refreshError ? `${outcome.text} (${refreshError})` : outcome.text, outcome.kind);
});

refreshBooks();
refreshTransferData();
