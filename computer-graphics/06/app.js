const GRID_WIDTH = 40;
const GRID_HEIGHT = 30;

const canvas = document.querySelector('#canvas');
const ctx = canvas.getContext('2d');
const scale = canvas.width / GRID_WIDTH;

const presetSelect = document.querySelector('#preset');
const pointsArea = document.querySelector('#points');
const clickModeBox = document.querySelector('#clickMode');
const stageSelect = document.querySelector('#stage');
const fillBox = document.querySelector('#fillResult');
const messageElement = document.querySelector('#message');

const STAGE_NAMES = ['исходный', 'LEFT', 'RIGHT', 'TOP', 'BOTTOM'];


// 1. Пересечение ребра с границей

function intersectVertical(a, b, xBoundary) {
  const t = (xBoundary - a.x) / (b.x - a.x);
  return {
    x: xBoundary,
    y: a.y + t * (b.y - a.y)
  };
}

function intersectHorizontal(a, b, yBoundary) {
  const t = (yBoundary - a.y) / (b.y - a.y);
  return {
    x: a.x + t * (b.x - a.x),
    y: yBoundary
  };
}


// 2. Одна граница. log (необязательно) получает запись о каждом ребре S -> P

const CASE_NAMES = {
  'in-in': 'inside, inside',
  'in-out': 'inside, outside',
  'out-in': 'outside, inside',
  'out-out': 'outside, outside'
};

function clipAgainstBoundary(polygon, isInside, getIntersection, log) {
  const output = [];

  if (polygon.length === 0) {
    return output;
  }

  let s = polygon[polygon.length - 1];

  for (const p of polygon) {
    const sInside = isInside(s);
    const pInside = isInside(p);
    const added = [];

    if (sInside && pInside) {
      added.push(p);
    } else if (sInside && !pInside) {
      added.push(getIntersection(s, p));
    } else if (!sInside && pInside) {
      added.push(getIntersection(s, p));
      added.push(p);
    }

    output.push(...added);

    if (log) {
      log.push({
        s,
        p,
        sInside,
        pInside,
        kind: `${sInside ? 'in' : 'out'}-${pInside ? 'in' : 'out'}`,
        added
      });
    }

    s = p;
  }

  return output;
}


// 3. Четыре границы по очереди. Возвращает все этапы и журналы переходов.

function getBoundaries(rect) {
  return [
    {
      name: 'LEFT',
      isInside: (p) => p.x >= rect.xmin,
      intersect: (a, b) => intersectVertical(a, b, rect.xmin)
    },
    {
      name: 'RIGHT',
      isInside: (p) => p.x <= rect.xmax,
      intersect: (a, b) => intersectVertical(a, b, rect.xmax)
    },
    {
      name: 'TOP',
      isInside: (p) => p.y >= rect.ymin,
      intersect: (a, b) => intersectHorizontal(a, b, rect.ymin)
    },
    {
      name: 'BOTTOM',
      isInside: (p) => p.y <= rect.ymax,
      intersect: (a, b) => intersectHorizontal(a, b, rect.ymax)
    }
  ];
}

// stages[0] - исходный, stages[1..4] - после LEFT, RIGHT, TOP, BOTTOM
function clipPolygonStages(polygon, rect) {
  const stages = [{ name: 'исходный', polygon, log: [] }];
  let current = polygon;

  for (const boundary of getBoundaries(rect)) {
    const log = [];
    current = clipAgainstBoundary(current, boundary.isInside, boundary.intersect, log);
    stages.push({ name: boundary.name, polygon: current, log });
  }

  return stages;
}

function clipPolygon(polygon, rect) {
  const stages = clipPolygonStages(polygon, rect);
  return stages[stages.length - 1].polygon;
}


// 4. Заливка результата: Scanline из ЛР5, строки берутся по центру клетки (y + 0.5)

function scanlineCells(polygon) {
  const cells = [];
  if (polygon.length < 3) {
    return cells;
  }

  for (let y = 0; y < GRID_HEIGHT; y += 1) {
    const yc = y + 0.5;
    const xs = [];

    for (let i = 0; i < polygon.length; i += 1) {
      const a = polygon[i];
      const b = polygon[(i + 1) % polygon.length];
      if (a.y === b.y) {
        continue;
      }
      if (yc < Math.min(a.y, b.y) || yc >= Math.max(a.y, b.y)) {
        continue;
      }
      xs.push(a.x + ((yc - a.y) * (b.x - a.x)) / (b.y - a.y));
    }

    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const from = Math.ceil(xs[i] - 0.5);
      const to = Math.floor(xs[i + 1] - 0.5);
      for (let x = from; x <= to; x += 1) {
        if (x >= 0 && x < GRID_WIDTH) {
          cells.push({ x, y });
        }
      }
    }
  }

  return cells;
}


// 5. Данные и ввод

let originalPolygon = [];
let rect = { xmin: 10, xmax: 30, ymin: 8, ymax: 22 };
let stages = [];

function formatNumber(value) {
  return String(+value.toFixed(3));
}

function formatPoint(p) {
  return `(${formatNumber(p.x)}, ${formatNumber(p.y)})`;
}

function formatPolygon(polygon) {
  return polygon.length ? polygon.map(formatPoint).join(' ') : 'пусто';
}

function pointsToText(points) {
  return points.map((p) => `${p[0]} ${p[1]}`).join('\n');
}

function showMessage(text, isError) {
  messageElement.textContent = text;
  messageElement.classList.toggle('error', Boolean(isError));
}

function parsePolygon(text) {
  const polygon = [];
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line !== '');

  for (const line of lines) {
    const parts = line.split(/[\s,;]+/);
    const x = Number(parts[0]);
    const y = Number(parts[1]);
    if (parts.length !== 2 || !Number.isFinite(x) || !Number.isFinite(y)) {
      return { error: `Не удалось разобрать строку "${line}". Нужно два числа: x y` };
    }
    if (x < 0 || x > GRID_WIDTH || y < 0 || y > GRID_HEIGHT) {
      return { error: `Точка (${x}, ${y}) вне поля 0..${GRID_WIDTH} по x и 0..${GRID_HEIGHT} по y` };
    }
    polygon.push({ x, y });
  }

  if (polygon.length < 3) {
    return { error: 'Нужно минимум 3 вершины' };
  }
  return { polygon };
}

function readRect() {
  const value = (id) => Number(document.querySelector(id).value);
  const r = {
    xmin: value('#xmin'),
    xmax: value('#xmax'),
    ymin: value('#ymin'),
    ymax: value('#ymax')
  };

  if (Object.values(r).some((v) => !Number.isFinite(v))) {
    return { error: 'Параметры окна должны быть числами' };
  }
  if (!(r.xmin < r.xmax)) {
    return { error: 'Нужно xmin < xmax' };
  }
  if (!(r.ymin < r.ymax)) {
    return { error: 'Нужно ymin < ymax' };
  }
  return { rect: r };
}

function run() {
  const parsed = parsePolygon(pointsArea.value);
  if (parsed.error) {
    showMessage(parsed.error, true);
    return false;
  }
  const rectResult = readRect();
  if (rectResult.error) {
    showMessage(rectResult.error, true);
    return false;
  }

  originalPolygon = parsed.polygon;
  rect = rectResult.rect;
  stages = clipPolygonStages(originalPolygon, rect);

  const final = stages[stages.length - 1].polygon;
  showMessage(
    final.length === 0
      ? 'Видимой части нет: после отсечения многоугольник пуст.'
      : `Исходный многоугольник: ${originalPolygon.length} вершин, после отсечения: ${final.length}.`
  );

  renderStagesTable();
  renderLog();
  render();
  return true;
}


// 6. Отрисовка

function toCanvas(p) {
  return { x: p.x * scale, y: p.y * scale };
}

function tracePolygon(polygon) {
  ctx.beginPath();
  polygon.forEach((p, i) => {
    const c = toCanvas(p);
    if (i === 0) {
      ctx.moveTo(c.x, c.y);
    } else {
      ctx.lineTo(c.x, c.y);
    }
  });
  ctx.closePath();
}

function render() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = '#e5e8e8';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= GRID_WIDTH; i += 1) {
    ctx.moveTo(i * scale + 0.5, 0);
    ctx.lineTo(i * scale + 0.5, canvas.height);
  }
  for (let j = 0; j <= GRID_HEIGHT; j += 1) {
    ctx.moveTo(0, j * scale + 0.5);
    ctx.lineTo(canvas.width, j * scale + 0.5);
  }
  ctx.stroke();

  if (stages.length === 0) {
    return;
  }

  const stage = stages[Number(stageSelect.value)];

  if (fillBox.checked) {
    ctx.fillStyle = 'rgba(231, 76, 60, 0.28)';
    for (const cell of scanlineCells(stage.polygon)) {
      ctx.fillRect(cell.x * scale, cell.y * scale, scale, scale);
    }
  }

  // Окно
  ctx.strokeStyle = '#2e86c1';
  ctx.lineWidth = 2;
  ctx.strokeRect(
    rect.xmin * scale,
    rect.ymin * scale,
    (rect.xmax - rect.xmin) * scale,
    (rect.ymax - rect.ymin) * scale
  );

  // Исходный многоугольник
  ctx.setLineDash([6, 4]);
  ctx.strokeStyle = '#7f8c8d';
  ctx.lineWidth = 1.5;
  tracePolygon(originalPolygon);
  ctx.stroke();
  ctx.setLineDash([]);

  // Результат выбранного этапа
  if (stage.polygon.length > 0) {
    ctx.strokeStyle = '#c0392b';
    ctx.lineWidth = 2.5;
    tracePolygon(stage.polygon);
    ctx.stroke();

    ctx.fillStyle = '#c0392b';
    for (const p of stage.polygon) {
      const c = toCanvas(p);
      ctx.beginPath();
      ctx.arc(c.x, c.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function renderStagesTable() {
  const body = document.querySelector('#stagesBody');
  body.innerHTML = '';

  for (const stage of stages) {
    const row = document.createElement('tr');
    const name = document.createElement('td');
    name.textContent = stage.name;
    const count = document.createElement('td');
    count.textContent = stage.polygon.length;
    const coords = document.createElement('td');
    coords.className = 'left';
    coords.textContent = formatPolygon(stage.polygon);
    row.append(name, count, coords);
    body.appendChild(row);
  }
}

function renderLog() {
  const body = document.querySelector('#logBody');
  const title = document.querySelector('#logTitle');
  body.innerHTML = '';

  const index = Number(stageSelect.value);
  if (index === 0 || stages.length === 0) {
    title.textContent = 'Для исходного многоугольника переходов нет. Выберите этап LEFT, RIGHT, TOP или BOTTOM.';
    return;
  }

  const stage = stages[index];
  title.textContent = `Граница ${stage.name}. Вход: ${stages[index - 1].polygon.length} вершин, выход: ${stage.polygon.length}.`;

  stage.log.forEach((entry, i) => {
    const row = document.createElement('tr');
    const values = [
      i + 1,
      formatPoint(entry.s),
      formatPoint(entry.p),
      entry.sInside ? 'inside' : 'outside',
      entry.pInside ? 'inside' : 'outside',
      CASE_NAMES[entry.kind],
      entry.added.length ? entry.added.map(formatPoint).join(' ') : 'ничего'
    ];
    for (const value of values) {
      const td = document.createElement('td');
      td.textContent = value;
      row.appendChild(td);
    }
    body.appendChild(row);
  });
}

function selectStage(index) {
  const max = STAGE_NAMES.length - 1;
  stageSelect.value = String(Math.max(0, Math.min(max, index)));
  renderLog();
  render();
}


// 7. Проверка по независимому эталону: чётно-нечётное правило для точки в многоугольнике

function pointInPolygon(polygon, x, y) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i];
    const b = polygon[j];
    if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

// Сколько пробных точек поля даёт разный ответ: "в исходном и в окне" и "в результате"
function referenceMismatch(original, result, r) {
  let mismatches = 0;
  let samples = 0;

  for (let i = 0; i < 55; i += 1) {
    for (let j = 0; j < 50; j += 1) {
      const x = 0.11 + i * 0.7313;
      const y = 0.07 + j * 0.6027;
      const expected = x >= r.xmin && x <= r.xmax && y >= r.ymin && y <= r.ymax && pointInPolygon(original, x, y);
      const actual = result.length >= 3 && pointInPolygon(result, x, y);
      samples += 1;
      if (expected !== actual) {
        mismatches += 1;
      }
    }
  }
  return { mismatches, samples };
}

function allInsideWindow(polygon, r) {
  const eps = 1e-9;
  return polygon.every((p) => p.x >= r.xmin - eps && p.x <= r.xmax + eps && p.y >= r.ymin - eps && p.y <= r.ymax + eps);
}


// 8. Обязательные тесты (окно 10, 30, 8, 22)

const TEST_RECT = { xmin: 10, xmax: 30, ymin: 8, ymax: 22 };

function toPoints(list) {
  return list.map((p) => ({ x: p[0], y: p[1] }));
}

// expectCount: ожидаемое число вершин результата; expectEmptyAt: на каком этапе должен стать пустым
const TESTS = [
  {
    name: 'Полностью внутри',
    points: [[14, 10], [26, 10], [20, 20]],
    expectCount: 3,
    unchanged: true
  },
  {
    name: 'Полностью снаружи',
    points: [[2, 2], [8, 2], [5, 6]],
    expectCount: 0,
    expectEmptyAt: 'LEFT'
  },
  {
    name: 'Пересекает одну границу (LEFT)',
    points: [[6, 12], [16, 10], [16, 20]],
    expectCount: 4
  },
  {
    name: 'Пересекает две границы (LEFT и TOP)',
    points: [[6, 4], [20, 4], [20, 16], [6, 16]],
    expectCount: 4
  },
  {
    name: 'Пересекает все четыре границы',
    points: [[20, 2], [38, 15], [20, 28], [2, 15]],
    expectCount: 8
  },
  {
    name: 'Вершина на границе',
    points: [[10, 15], [20, 10], [20, 20]],
    expectCount: 3,
    unchanged: true
  },
  {
    name: 'Ребро идёт вдоль границы',
    points: [[10, 10], [35, 10], [35, 20], [10, 20]],
    expectCount: 4
  },
  {
    name: 'Невыпуклый исходный многоугольник',
    points: [[6, 6], [20, 6], [20, 12], [14, 12], [14, 18], [20, 18], [20, 24], [6, 24]],
    expectCount: 8
  },
  {
    name: 'Результат пуст (исчезает на BOTTOM)',
    points: [[14, 25], [26, 25], [20, 28]],
    expectCount: 0,
    expectEmptyAt: 'BOTTOM'
  },
  {
    name: 'Дополнительно: невыпуклый, результат из двух частей',
    points: [[12, 4], [16, 4], [16, 26], [24, 26], [24, 4], [28, 4], [28, 30], [12, 30]],
    expectCount: null,
    note: 'две части соединены вырожденными рёбрами вдоль границы'
  }
];

function runOneTest(test) {
  const polygon = toPoints(test.points);
  const testStages = clipPolygonStages(polygon, TEST_RECT);
  const result = testStages[testStages.length - 1].polygon;
  const reference = referenceMismatch(polygon, result, TEST_RECT);

  const problems = [];
  if (test.expectCount !== null && result.length !== test.expectCount) {
    problems.push(`ожидалось ${test.expectCount} вершин`);
  }
  if (!allInsideWindow(result, TEST_RECT)) {
    problems.push('есть вершина вне окна');
  }
  if (reference.mismatches !== 0) {
    problems.push(`расхождение с эталоном в ${reference.mismatches} точках`);
  }
  if (test.unchanged && formatPolygon(result) !== formatPolygon(polygon)) {
    problems.push('многоугольник должен остаться без изменений');
  }
  if (test.expectEmptyAt) {
    const firstEmpty = testStages.find((s) => s.polygon.length === 0);
    if (!firstEmpty || firstEmpty.name !== test.expectEmptyAt) {
      problems.push(`должен стать пустым на ${test.expectEmptyAt}`);
    }
  }

  const counts = testStages.map((s) => s.polygon.length).join(' > ');
  const text = `вершин по этапам: ${counts}; эталон: ${reference.samples - reference.mismatches} из ${reference.samples} точек совпали${test.note ? '; ' + test.note : ''}`;
  return { ok: problems.length === 0, text: problems.length ? `${text}; ПРОБЛЕМА: ${problems.join(', ')}` : text };
}

function runTests() {
  const body = document.querySelector('#testsBody');
  body.innerHTML = '';
  let passed = 0;

  TESTS.forEach((test, index) => {
    const result = runOneTest(test);
    if (result.ok) {
      passed += 1;
    }

    const row = document.createElement('tr');
    for (const value of [index + 1, test.name, result.text]) {
      const td = document.createElement('td');
      td.textContent = value;
      row.appendChild(td);
    }

    const status = document.createElement('td');
    status.textContent = result.ok ? 'OK' : 'ОШИБКА';
    status.className = result.ok ? 'pass' : 'fail';
    row.appendChild(status);

    const showCell = document.createElement('td');
    const button = document.createElement('button');
    button.textContent = 'Показать';
    button.addEventListener('click', () => {
      loadTest(index);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    showCell.appendChild(button);
    row.appendChild(showCell);

    body.appendChild(row);
  });

  document.querySelector('#testSummary').textContent = `Пройдено ${passed} из ${TESTS.length}`;
  return passed;
}

function loadTest(index) {
  presetSelect.value = String(index);
  pointsArea.value = pointsToText(TESTS[index].points);
  document.querySelector('#xmin').value = TEST_RECT.xmin;
  document.querySelector('#xmax').value = TEST_RECT.xmax;
  document.querySelector('#ymin').value = TEST_RECT.ymin;
  document.querySelector('#ymax').value = TEST_RECT.ymax;
  run();
  selectStage(STAGE_NAMES.length - 1);
}


// 9. Подключение интерфейса

TESTS.forEach((test, index) => {
  const option = document.createElement('option');
  option.value = String(index);
  option.textContent = `${index + 1}. ${test.name}`;
  presetSelect.appendChild(option);
});

STAGE_NAMES.forEach((name, index) => {
  const option = document.createElement('option');
  option.value = String(index);
  option.textContent = index === 0 ? 'исходный' : `после ${name}`;
  stageSelect.appendChild(option);
});

presetSelect.addEventListener('change', () => loadTest(Number(presetSelect.value)));
document.querySelector('#run').addEventListener('click', () => {
  if (run()) {
    selectStage(STAGE_NAMES.length - 1);
  }
});
document.querySelector('#clearPoly').addEventListener('click', () => {
  pointsArea.value = '';
  clickModeBox.checked = true;
  showMessage('Вершины очищены. Кликайте по полю, чтобы добавить новые.');
});
stageSelect.addEventListener('change', () => selectStage(Number(stageSelect.value)));
document.querySelector('#stagePrev').addEventListener('click', () => selectStage(Number(stageSelect.value) - 1));
document.querySelector('#stageNext').addEventListener('click', () => selectStage(Number(stageSelect.value) + 1));
fillBox.addEventListener('change', render);
document.querySelector('#runTests').addEventListener('click', runTests);

canvas.addEventListener('click', (event) => {
  if (!clickModeBox.checked) {
    return;
  }
  const box = canvas.getBoundingClientRect();
  const x = Math.round(((event.clientX - box.left) / box.width) * GRID_WIDTH);
  const y = Math.round(((event.clientY - box.top) / box.height) * GRID_HEIGHT);
  const text = pointsArea.value.trim();
  pointsArea.value = (text ? text + '\n' : '') + `${x} ${y}`;

  // Пока вершин меньше трёх, просто показываем набираемый контур
  const parsed = parsePolygon(pointsArea.value);
  if (parsed.polygon) {
    run();
  } else {
    showMessage(`Добавлена вершина (${x}, ${y}). Нужно минимум 3 вершины.`);
  }
});

loadTest(2);
