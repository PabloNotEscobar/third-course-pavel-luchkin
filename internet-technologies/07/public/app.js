// Состояние страницы: текущая копия данных с сервера
let books = [];
let loading = false;

const form = document.querySelector('#book-form');
const titleInput = document.querySelector('#book-title');
const authorInput = document.querySelector('#book-author');
const yearInput = document.querySelector('#book-year');
const listElement = document.querySelector('#book-list');
const messageElement = document.querySelector('#message');
const statusElement = document.querySelector('#status');
const reloadButton = document.querySelector('#reload');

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

function render() {
  listElement.replaceChildren();

  if (books.length === 0 && !loading) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'Список пуст';
    listElement.append(li);
    return;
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
}

async function refreshBooks() {
  loading = true;
  reloadButton.disabled = true;
  statusElement.textContent = 'Загрузка...';
  render();

  try {
    books = await request('/api/books');
    statusElement.textContent = `Данные загружены, записей: ${books.length}`;
    return true;
  } catch (error) {
    statusElement.textContent = 'Ошибка запроса';
    showMessage(error.message, 'error');
    return false;
  } finally {
    loading = false;
    reloadButton.disabled = false;
    render();
  }
}

async function createBook(book) {
  return request('/api/books', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(book)
  });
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
    await createBook({ title, author, year: Number(yearText) });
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

reloadButton.addEventListener('click', async () => {
  showMessage('');
  if (await refreshBooks()) {
    showMessage('Список обновлён', 'ok');
  }
});

refreshBooks();
