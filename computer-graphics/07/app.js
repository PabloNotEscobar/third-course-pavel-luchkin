const UNIT = 30;      // пикселей Canvas на одну единицу модели
const FIELD_W = 20;    // ширина поля в единицах
const FIELD_H = 15;    // высота поля в единицах
const EPS = 1e-9;

const canvas = document.querySelector('#canvas');
const ctx = canvas.getContext('2d');

const pointsArea = document.querySelector('#points');
const clickModeBox = document.querySelector('#clickMode');
const orderSelect = document.querySelector('#order');
const showOtherBox = document.querySelector('#showOther');
const centerPick = document.querySelector('#centerPick');
const messageElement = document.querySelector('#message');

const DEFAULT_POLYGON = [[2, 2], [6, 2], [7, 5], [3, 7]];
const DEMO_PARAMS = { tx: 6, ty: 1, sx: 1.5, sy: 1, angle: 45, cx: 4.5, cy: 4 };


// 1. Матрицы 3 x 3 (векторы-столбцы). Ничего не рисуют и не используют ctx.translate/rotate/scale.

function identity() {
  return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
}

function translation(tx, ty) {
  return [
    [1, 0, tx],
    [0, 1, ty],
    [0, 0, 1]
  ];
}

function scaling(sx, sy) {
  return [
    [sx, 0, 0],
    [0, sy, 0],
    [0, 0, 1]
  ];
}

function rotation(degrees) {
  const angle = degrees * Math.PI / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);

  return [
    [c, -s, 0],
    [s, c, 0],
    [0, 0, 1]
  ];
}

// C = A * B: к точке первой применяется правая матрица B
function multiplyMatrices(a, b) {
  const result = Array.from({ length: 3 }, () => [0, 0, 0]);

  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      for (let k = 0; k < 3; k += 1) {
        result[i][j] += a[i][k] * b[k][j];
      }
    }
  }

  return result;
}

function transformPoint(m, p) {
  return {
    x: m[0][0] * p.x + m[0][1] * p.y + m[0][2],
    y: m[1][0] * p.x + m[1][1] * p.y + m[1][2]
  };
}

function transformPolygon(m, polygon) {
  return polygon.map((p) => transformPoint(m, p));
}

// Преобразование m, выполненное вокруг центра (cx, cy): T(c) * m * T(-c)
function aroundCenter(m, cx, cy) {
  return multiplyMatrices(translation(cx, cy), multiplyMatrices(m, translation(-cx, -cy)));
}

// Итоговая матрица для двух порядков. Масштаб всегда первый и всегда вокруг центра.
//   A: масштаб, поворот вокруг центра, перенос:   M = T * Rc * Sc
//   B: масштаб, перенос, поворот вокруг центра:   M = Rc * T * Sc
function buildMatrix(params, order) {
  const sc = aroundCenter(scaling(params.sx, params.sy), params.cx, params.cy);
  const rc = aroundCenter(rotation(params.angle), params.cx, params.cy);
  const t = translation(params.tx, params.ty);

  if (order === 'A') {
    return multiplyMatrices(t, multiplyMatrices(rc, sc));
  }
  return multiplyMatrices(rc, multiplyMatrices(t, sc));
}

const ORDER_FORMULAS = {
  A: 'M = T(tx,ty) * T(c) * R(a) * S(sx,sy) * T(-c)',
  B: 'M = T(c) * R(a) * T(-c) * T(tx,ty) * T(c) * S(sx,sy) * T(-c)'
};

// Исходный массив не меняется: возвращается новый
function compute(polygon, params, order) {
  const matrix = buildMatrix(params, order);
  return { matrix, points: transformPolygon(matrix, polygon) };
}


// 2. Форматирование

function formatNumber(value) {
  const rounded = +value.toFixed(3);
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

function formatMatrix(m) {
  const cells = m.map((row) => row.map(formatNumber));
  const width = Math.max(...cells.flat().map((s) => s.length));
  return cells.map((row) => '| ' + row.map((s) => s.padStart(width)).join('  ') + ' |').join('\n');
}

function showMessage(text, isError) {
  messageElement.textContent = text;
  messageElement.classList.toggle('error', Boolean(isError));
}


// 3. Состояние страницы

let originalPolygon = [];   // исходные вершины (читаются из текстового поля)
let params = { ...DEMO_PARAMS };
let results = null;         // { A, B } после "Применить"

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
    polygon.push({ x, y });
  }

  if (polygon.length < 4) {
    return { error: 'Нужно минимум 4 вершины' };
  }
  return { polygon };
}

function readParams() {
  // Пустое поле не считается нулём
  const read = (id) => {
    const text = document.querySelector('#' + id).value.trim();
    return text === '' ? NaN : Number(text);
  };
  const p = {
    tx: read('tx'), ty: read('ty'),
    sx: read('sx'), sy: read('sy'),
    angle: read('angle'),
    cx: read('cx'), cy: read('cy')
  };
  const bad = Object.entries(p).find(([, v]) => !Number.isFinite(v));
  if (bad) {
    return { error: `Поле ${bad[0]} должно быть числом` };
  }
  return { params: p };
}

function writeParams(p) {
  for (const [key, value] of Object.entries(p)) {
    document.querySelector('#' + key).value = value;
  }
}

function pointsToText(list) {
  return list.map((p) => `${p[0]} ${p[1]}`).join('\n');
}

// Каждое "Применить" заново читает исходные вершины и параметры и считает с нуля
function apply() {
  const parsed = parsePolygon(pointsArea.value);
  if (parsed.error) {
    showMessage(parsed.error, true);
    return false;
  }
  const read = readParams();
  if (read.error) {
    showMessage(read.error, true);
    return false;
  }

  originalPolygon = parsed.polygon;
  params = read.params;
  results = {
    A: compute(originalPolygon, params, 'A'),
    B: compute(originalPolygon, params, 'B')
  };

  const note = params.sx === 0 || params.sy === 0 ? ' Масштаб 0 вырождает фигуру в отрезок или точку.' : '';
  showMessage(`Применено. Порядок ${orderSelect.value}.${note}`);
  fillCenterOptions();
  render();
  renderTable();
  renderMatrices();
  return true;
}

function fillCenterOptions(polygon = originalPolygon) {
  const previous = centerPick.value;
  centerPick.innerHTML = '';

  const options = [['manual', 'вручную'], ['mean', 'среднее вершин']];
  polygon.forEach((_, i) => options.push([`p${i}`, `вершина P${i}`]));
  for (const [value, label] of options) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    centerPick.appendChild(option);
  }
  centerPick.value = [...centerPick.options].some((o) => o.value === previous) ? previous : 'manual';
}

centerPick.addEventListener('change', () => {
  const parsed = parsePolygon(pointsArea.value);
  const poly = parsed.polygon;
  if (!poly || centerPick.value === 'manual') {
    return;
  }
  let center;
  if (centerPick.value === 'mean') {
    center = {
      x: poly.reduce((s, p) => s + p.x, 0) / poly.length,
      y: poly.reduce((s, p) => s + p.y, 0) / poly.length
    };
  } else {
    center = poly[Number(centerPick.value.slice(1))];
  }
  document.querySelector('#cx').value = +center.x.toFixed(6);
  document.querySelector('#cy').value = +center.y.toFixed(6);
});


// 4. Отрисовка. Координаты модели переводятся в Canvas только здесь, без ctx.transform.

function toCanvas(p) {
  return { x: p.x * UNIT, y: p.y * UNIT };
}

function drawPolygon(points, color, width, dashed) {
  if (points.length === 0) {
    return;
  }
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dashed ? [6, 4] : []);
  ctx.beginPath();
  points.forEach((p, i) => {
    const c = toCanvas(p);
    if (i === 0) {
      ctx.moveTo(c.x, c.y);
    } else {
      ctx.lineTo(c.x, c.y);
    }
  });
  ctx.closePath();
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.font = '11px Arial';
  points.forEach((p, i) => {
    const c = toCanvas(p);
    ctx.beginPath();
    ctx.arc(c.x, c.y, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillText(`P${i}`, c.x + 5, c.y - 5);
  });
  ctx.restore();
}

function render() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = '#e5e8e8';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i <= FIELD_W; i += 1) {
    ctx.moveTo(i * UNIT + 0.5, 0);
    ctx.lineTo(i * UNIT + 0.5, canvas.height);
  }
  for (let j = 0; j <= FIELD_H; j += 1) {
    ctx.moveTo(0, j * UNIT + 0.5);
    ctx.lineTo(canvas.width, j * UNIT + 0.5);
  }
  ctx.stroke();

  ctx.fillStyle = '#aab7b8';
  ctx.font = '10px Arial';
  for (let i = 0; i <= FIELD_W; i += 5) {
    ctx.fillText(String(i), i * UNIT + 3, 11);
  }
  for (let j = 5; j <= FIELD_H; j += 5) {
    ctx.fillText(String(j), 3, j * UNIT - 3);
  }

  drawPolygon(originalPolygon, '#7f8c8d', 2, true);

  if (results) {
    const selected = orderSelect.value;
    const other = selected === 'A' ? 'B' : 'A';

    if (showOtherBox.checked) {
      drawPolygon(results[other].points, '#27ae60', 2, false);
    }
    drawPolygon(results[selected].points, '#c0392b', 2.5, false);

    const c = toCanvas({ x: params.cx, y: params.cy });
    ctx.strokeStyle = '#2e86c1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(c.x, c.y, 6, 0, Math.PI * 2);
    ctx.moveTo(c.x - 10, c.y);
    ctx.lineTo(c.x + 10, c.y);
    ctx.moveTo(c.x, c.y - 10);
    ctx.lineTo(c.x, c.y + 10);
    ctx.stroke();
  }
}

function renderTable() {
  const body = document.querySelector('#vertsBody');
  body.innerHTML = '';
  const selected = orderSelect.value;
  const other = selected === 'A' ? 'B' : 'A';

  document.querySelector('#thSelected').textContent = `новые (порядок ${selected})`;
  document.querySelector('#thOther').textContent = `порядок ${other}`;

  originalPolygon.forEach((p, i) => {
    const n = results[selected].points[i];
    const o = results[other].points[i];
    const row = document.createElement('tr');
    for (const value of [`P${i}`, p.x, p.y, n.x, n.y, o.x, o.y]) {
      const td = document.createElement('td');
      td.textContent = typeof value === 'number' ? formatNumber(value) : value;
      row.appendChild(td);
    }
    body.appendChild(row);
  });
}

function renderMatrices() {
  const selected = orderSelect.value;
  const other = selected === 'A' ? 'B' : 'A';
  const lines = [];

  lines.push(`T(tx,ty), tx = ${formatNumber(params.tx)}, ty = ${formatNumber(params.ty)}`);
  lines.push(formatMatrix(translation(params.tx, params.ty)));
  lines.push('');
  lines.push(`S(sx,sy), sx = ${formatNumber(params.sx)}, sy = ${formatNumber(params.sy)}`);
  lines.push(formatMatrix(scaling(params.sx, params.sy)));
  lines.push('');
  lines.push(`R(a), a = ${formatNumber(params.angle)} градусов`);
  lines.push(formatMatrix(rotation(params.angle)));
  lines.push('');
  lines.push(`Итоговая матрица, порядок ${selected}. ${ORDER_FORMULAS[selected]}, c = (${formatNumber(params.cx)}, ${formatNumber(params.cy)})`);
  lines.push(formatMatrix(results[selected].matrix));
  lines.push('');
  lines.push(`Для сравнения, порядок ${other}. ${ORDER_FORMULAS[other]}`);
  lines.push(formatMatrix(results[other].matrix));

  document.querySelector('#matrices').textContent = lines.join('\n');
}


// 5. Обязательные проверки

function near(a, b) {
  return Math.abs(a - b) < EPS;
}

function maxDiff(p, q) {
  let max = 0;
  p.forEach((a, i) => {
    max = Math.max(max, Math.abs(a.x - q[i].x), Math.abs(a.y - q[i].y));
  });
  return max;
}

function toPoints(list) {
  return list.map((p) => ({ x: p[0], y: p[1] }));
}

function signedArea(poly) {
  let sum = 0;
  poly.forEach((a, i) => {
    const b = poly[(i + 1) % poly.length];
    sum += a.x * b.y - b.x * a.y;
  });
  return sum / 2;
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

const NEUTRAL = { tx: 0, ty: 0, sx: 1, sy: 1, angle: 0, cx: 0, cy: 0 };

const TESTS = [
  {
    name: 'Перенос (0, 0) не меняет фигуру',
    run() {
      const poly = toPoints(DEFAULT_POLYGON);
      const diff = maxDiff(poly, transformPolygon(translation(0, 0), poly));
      return { ok: diff === 0, text: `максимальное отклонение ${diff}` };
    }
  },
  {
    name: 'Масштаб (1, 1) не меняет фигуру',
    run() {
      const poly = toPoints(DEFAULT_POLYGON);
      const diff = maxDiff(poly, transformPolygon(scaling(1, 1), poly));
      return { ok: diff === 0, text: `максимальное отклонение ${diff}` };
    }
  },
  {
    name: 'Поворот 360 градусов возвращает координаты',
    run() {
      const poly = toPoints(DEFAULT_POLYGON);
      const diff = maxDiff(poly, transformPolygon(rotation(360), poly));
      return { ok: diff < EPS, text: `максимальное отклонение ${diff.toExponential(2)} (допуск ${EPS})` };
    }
  },
  {
    name: 'Поворот 90 градусов вокруг (0, 0): (2, 1) -> (-1, 2)',
    run() {
      const r = transformPoint(rotation(90), { x: 2, y: 1 });
      return { ok: near(r.x, -1) && near(r.y, 2), text: `получено (${formatNumber(r.x)}, ${formatNumber(r.y)})` };
    }
  },
  {
    name: 'Поворот вокруг вершины оставляет её на месте',
    run() {
      const poly = toPoints(DEFAULT_POLYGON);
      const lines = [];
      let ok = true;

      poly.forEach((center, k) => {
        for (const order of ['A', 'B']) {
          const p = { ...NEUTRAL, angle: 37, cx: center.x, cy: center.y };
          const result = compute(poly, p, order).points;
          const stays = near(result[k].x, center.x) && near(result[k].y, center.y);
          const moved = poly.every((q, i) => i === k || dist(q, result[i]) > 0.1);
          const keepsDistance = poly.every((q, i) => near(dist(q, center), dist(result[i], center)));
          ok = ok && stays && moved && keepsDistance;
        }
        lines.push(`P${k}`);
      });
      return { ok, text: `угол 37 градусов, центр по очереди ${lines.join(', ')}, оба порядка: вершина на месте, остальные сдвинуты, расстояния до центра сохранены` };
    }
  },
  {
    name: 'T * R и R * T дают разные результаты (пример раздела 9)',
    run() {
      const p = { x: 2, y: 1 };
      const trThenMove = transformPoint(multiplyMatrices(translation(3, 0), rotation(90)), p);
      const moveThenRot = transformPoint(multiplyMatrices(rotation(90), translation(3, 0)), p);
      const viaParams = {
        a: transformPoint(buildMatrix({ ...NEUTRAL, tx: 3, angle: 90 }, 'A'), p),
        b: transformPoint(buildMatrix({ ...NEUTRAL, tx: 3, angle: 90 }, 'B'), p)
      };
      const ok =
        near(trThenMove.x, 2) && near(trThenMove.y, 2) &&
        near(moveThenRot.x, -1) && near(moveThenRot.y, 5) &&
        near(viaParams.a.x, 2) && near(viaParams.a.y, 2) &&
        near(viaParams.b.x, -1) && near(viaParams.b.y, 5);
      return {
        ok,
        text: `T*R: (${formatNumber(trThenMove.x)}, ${formatNumber(trThenMove.y)}); R*T: (${formatNumber(moveThenRot.x)}, ${formatNumber(moveThenRot.y)}); режимы A и B дают те же точки`
      };
    }
  },
  {
    name: 'Отрицательный масштаб даёт отражение',
    run() {
      const poly = toPoints(DEFAULT_POLYGON);
      const cx = 4.5;
      const cy = 4;
      const result = transformPolygon(aroundCenter(scaling(-1, 1), cx, cy), poly);
      const mirrored = poly.every((p, i) => near(result[i].x, 2 * cx - p.x) && near(result[i].y, p.y));
      const flipped = signedArea(poly) * signedArea(result) < 0;
      return { ok: mirrored && flipped, text: `x' = 2*cx - x, y не меняется; знак ориентации (площади) сменился: ${flipped}` };
    }
  },
  {
    name: 'Повторное изменение параметров считается от исходной фигуры',
    run() {
      // Проверяем настоящий путь страницы: apply() дважды с разными параметрами
      const saved = { text: pointsArea.value, params: { ...params }, order: orderSelect.value };
      const first = { tx: 5, ty: 5, sx: 2, sy: 2, angle: 90, cx: 1, cy: 1 };
      const second = { tx: -2, ty: 1, sx: 0.5, sy: 1.5, angle: 30, cx: 4.5, cy: 4 };
      const poly = toPoints(DEFAULT_POLYGON);

      pointsArea.value = pointsToText(DEFAULT_POLYGON);
      writeParams(first);
      apply();
      writeParams(second);
      apply();

      const viaPage = results.A.points;
      const direct = compute(poly, second, 'A').points;
      const diff = maxDiff(viaPage, direct);
      const originalIntact = maxDiff(originalPolygon, poly) === 0;

      pointsArea.value = saved.text;
      writeParams(saved.params);
      orderSelect.value = saved.order;
      apply();
      showMessage('');

      return { ok: diff < EPS && originalIntact, text: `после двух нажатий отклонение от расчёта "с нуля" ${diff}; исходные вершины не изменились: ${originalIntact}` };
    }
  },
  {
    name: 'Дополнительно: матрица совпадает с прямой формулой поворота вокруг центра',
    run() {
      const poly = toPoints(DEFAULT_POLYGON);
      const cx = 3;
      const cy = 6;
      const deg = 53;
      const a = deg * Math.PI / 180;
      const viaMatrix = transformPolygon(aroundCenter(rotation(deg), cx, cy), poly);
      const direct = poly.map((p) => ({
        x: cx + (p.x - cx) * Math.cos(a) - (p.y - cy) * Math.sin(a),
        y: cy + (p.x - cx) * Math.sin(a) + (p.y - cy) * Math.cos(a)
      }));
      const diff = maxDiff(viaMatrix, direct);
      return { ok: diff < EPS, text: `отклонение ${diff.toExponential(2)}` };
    }
  }
];

function runTests() {
  const body = document.querySelector('#testsBody');
  body.innerHTML = '';
  let passed = 0;

  TESTS.forEach((test, index) => {
    const result = test.run();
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
    body.appendChild(row);
  });

  document.querySelector('#testSummary').textContent = `Пройдено ${passed} из ${TESTS.length}`;
  return passed;
}


// 6. Подключение интерфейса

document.querySelector('#apply').addEventListener('click', apply);
orderSelect.addEventListener('change', () => {
  if (results) {
    render();
    renderTable();
    renderMatrices();
    showMessage(`Порядок ${orderSelect.value}.`);
  }
});
showOtherBox.addEventListener('change', render);

document.querySelector('#reset').addEventListener('click', () => {
  pointsArea.value = pointsToText(DEFAULT_POLYGON);
  writeParams({ tx: 0, ty: 0, sx: 1, sy: 1, angle: 0, cx: 4.5, cy: 4 });
  centerPick.value = 'manual';
  apply();
  showMessage('Сброс: исходная фигура, нейтральные параметры. Результат совпадает с исходной фигурой.');
});

document.querySelector('#clearPoly').addEventListener('click', () => {
  pointsArea.value = '';
  clickModeBox.checked = true;
  showMessage('Вершины очищены. Кликайте по полю, чтобы добавить новые (нужно минимум 4).');
});

document.querySelector('#runTests').addEventListener('click', runTests);

pointsArea.addEventListener('input', () => {
  const parsed = parsePolygon(pointsArea.value);
  if (parsed.polygon) {
    fillCenterOptions(parsed.polygon);
  }
});

canvas.addEventListener('click', (event) => {
  if (!clickModeBox.checked) {
    return;
  }
  const box = canvas.getBoundingClientRect();
  const x = Math.round(((event.clientX - box.left) / box.width) * FIELD_W);
  const y = Math.round(((event.clientY - box.top) / box.height) * FIELD_H);
  const text = pointsArea.value.trim();
  pointsArea.value = (text ? text + '\n' : '') + `${x} ${y}`;

  if (parsePolygon(pointsArea.value).polygon) {
    apply();
  } else {
    showMessage(`Добавлена вершина (${x}, ${y}). Нужно минимум 4 вершины.`);
  }
});

pointsArea.value = pointsToText(DEFAULT_POLYGON);
writeParams(DEMO_PARAMS);
apply();
