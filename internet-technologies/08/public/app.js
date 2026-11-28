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
  await refreshBooks();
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
  await refreshBooks();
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

refreshBooks();
