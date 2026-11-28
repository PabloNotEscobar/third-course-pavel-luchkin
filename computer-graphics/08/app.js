const EPS = 1e-9;
const ORTHO_PIXELS_PER_UNIT = 50;   // для ортографической проекции: пикселей на единицу модели
const SPIN_SPEED = 30;              // градусов в секунду при автоматическом вращении

const canvas = document.querySelector('#canvas');
const ctx = canvas.getContext('2d');
const WIDTH = canvas.width;
const HEIGHT = canvas.height;


// 1. Матрицы 4 x 4 (векторы-столбцы). Canvas ctx.translate/rotate/scale не используется.

function identity4() {
  return [
    [1, 0, 0, 0],
    [0, 1, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1]
  ];
}

function translation3D(tx, ty, tz) {
  return [
    [1, 0, 0, tx],
    [0, 1, 0, ty],
    [0, 0, 1, tz],
    [0, 0, 0, 1]
  ];
}

function scaling3D(sx, sy, sz) {
  return [
    [sx, 0, 0, 0],
    [0, sy, 0, 0],
    [0, 0, sz, 0],
    [0, 0, 0, 1]
  ];
}

function rotationX(degrees) {
  const a = degrees * Math.PI / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [
    [1, 0, 0, 0],
    [0, c, -s, 0],
    [0, s, c, 0],
    [0, 0, 0, 1]
  ];
}

function rotationY(degrees) {
  const a = degrees * Math.PI / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [
    [c, 0, s, 0],
    [0, 1, 0, 0],
    [-s, 0, c, 0],
    [0, 0, 0, 1]
  ];
}

function rotationZ(degrees) {
  const a = degrees * Math.PI / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [
    [c, -s, 0, 0],
    [s, c, 0, 0],
    [0, 0, 1, 0],
    [0, 0, 0, 1]
  ];
}

// C = A * B: к точке первой применяется правая матрица B
function multiply4(a, b) {
  const result = Array.from({ length: 4 }, () => [0, 0, 0, 0]);

  for (let i = 0; i < 4; i += 1) {
    for (let j = 0; j < 4; j += 1) {
      for (let k = 0; k < 4; k += 1) {
        result[i][j] += a[i][k] * b[k][j];
      }
    }
  }

  return result;
}

function transform3D(m, p) {
  const v = [p.x, p.y, p.z, 1];
  const r = [0, 0, 0, 0];

  for (let i = 0; i < 4; i += 1) {
    for (let j = 0; j < 4; j += 1) {
      r[i] += m[i][j] * v[j];
    }
  }

  return { x: r[0], y: r[1], z: r[2], w: r[3] };
}


// 2. Геометрия: вершины и рёбра хранятся отдельно и никогда не изменяются

const MODELS = {
  cube: {
    name: 'Куб',
    vertices: [
      { x: -1, y: -1, z: -1 },
      { x: 1, y: -1, z: -1 },
      { x: 1, y: 1, z: -1 },
      { x: -1, y: 1, z: -1 },
      { x: -1, y: -1, z: 1 },
      { x: 1, y: -1, z: 1 },
      { x: 1, y: 1, z: 1 },
      { x: -1, y: 1, z: 1 }
    ],
    edges: [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7]
    ]
  },
  pyramid: {
    name: 'Пирамида',
    vertices: [
      { x: -1, y: -1, z: -1 },
      { x: 1, y: -1, z: -1 },
      { x: 1, y: -1, z: 1 },
      { x: -1, y: -1, z: 1 },
      { x: 0, y: 1, z: 0 }
    ],
    edges: [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [0, 4], [1, 4], [2, 4], [3, 4]
    ]
  }
};

Object.values(MODELS).forEach((model) => {
  Object.freeze(model.vertices);
  model.vertices.forEach(Object.freeze);
});


// 3. Параметры сцены

const DEFAULTS = {
  model: 'cube',
  ax: 0, ay: 0, az: 0,
  scale: 1,
  tz: 5,
  f: 250,
  near: 0.1,
  projection: 'perspective',
  vertex: 0
};

const state = { ...DEFAULTS, playing: false };

// M = T * Rz * Ry * Rx * S: сначала масштаб, потом повороты X, Y, Z, в конце перенос вперёд на tz
function buildModelMatrix(p) {
  const rotation = multiply4(rotationZ(p.az), multiply4(rotationY(p.ay), rotationX(p.ax)));
  const linear = multiply4(rotation, scaling3D(p.scale, p.scale, p.scale));
  return multiply4(translation3D(0, 0, p.tz), linear);
}


// 4. Проекции и отсечение по ближней плоскости

function projectOrtho(p, width, height, scale) {
  return {
    x: width / 2 + p.x * scale,
    y: height / 2 - p.y * scale
  };
}

function projectPerspective(p, width, height, focal) {
  if (p.z <= 0) {
    return null;
  }
  return {
    x: width / 2 + focal * p.x / p.z,
    y: height / 2 - focal * p.y / p.z
  };
}

// Ребро в координатах камеры: оставляем только часть с z >= near
function clipEdgeNear(a, b, near = 0.1) {
  const inA = a.z >= near;
  const inB = b.z >= near;

  if (!inA && !inB) return null;
  if (inA && inB) return [a, b];

  const t = (near - a.z) / (b.z - a.z);
  const cut = {
    x: a.x + t * (b.x - a.x),
    y: a.y + t * (b.y - a.y),
    z: near
  };

  return inA ? [a, cut] : [cut, b];
}

function projectPoint(p, params) {
  if (params.projection === 'ortho') {
    return projectOrtho(p, WIDTH, HEIGHT, ORTHO_PIXELS_PER_UNIT);
  }
  return projectPerspective(p, WIDTH, HEIGHT, params.f);
}


// 5. Расчёт кадра из исходных вершин и текущих параметров (исходные вершины не меняются)

function computeFrame(p) {
  const model = MODELS[p.model];
  const matrix = buildModelMatrix(p);
  const camera = model.vertices.map((v) => transform3D(matrix, v));

  const segments = [];
  for (const [i, j] of model.edges) {
    const clipped = clipEdgeNear(camera[i], camera[j], p.near);
    if (!clipped) {
      continue;
    }
    const a = projectPoint(clipped[0], p);
    const b = projectPoint(clipped[1], p);
    if (a && b) {
      segments.push({ a, b });
    }
  }

  // Экранная точка вершины или null, если вершина ближе ближней плоскости
  const screen = camera.map((c) => (c.z >= p.near ? projectPoint(c, p) : null));

  return { model, matrix, camera, segments, screen };
}


// 6. Отрисовка. Canvas только рисует уже посчитанные двумерные линии.

function draw() {
  const frame = computeFrame(state);

  ctx.clearRect(0, 0, WIDTH, HEIGHT);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Центр экрана
  ctx.strokeStyle = '#e5e8e8';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(WIDTH / 2 + 0.5, 0);
  ctx.lineTo(WIDTH / 2 + 0.5, HEIGHT);
  ctx.moveTo(0, HEIGHT / 2 + 0.5);
  ctx.lineTo(WIDTH, HEIGHT / 2 + 0.5);
  ctx.stroke();

  ctx.strokeStyle = '#1f618d';
  ctx.lineWidth = 2;
  for (const { a, b } of frame.segments) {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }

  ctx.font = '12px Arial';
  frame.screen.forEach((point, index) => {
    if (!point) {
      return;
    }
    const selected = index === state.vertex;
    ctx.fillStyle = selected ? '#c0392b' : '#1f618d';
    ctx.beginPath();
    ctx.arc(point.x, point.y, selected ? 5 : 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = selected ? '#c0392b' : '#566573';
    ctx.fillText(`V${index}`, point.x + 6, point.y - 6);
  });

  updateInfo(frame);
}

function formatNumber(value) {
  const rounded = +value.toFixed(3);
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

function formatPoint(p) {
  return `(${formatNumber(p.x)}, ${formatNumber(p.y)}, ${formatNumber(p.z)})`;
}

function formatMatrix(m) {
  const cells = m.map((row) => row.map(formatNumber));
  const width = Math.max(...cells.flat().map((s) => s.length));
  return cells.map((row) => '| ' + row.map((s) => s.padStart(width)).join('  ') + ' |').join('\n');
}

function updateInfo(frame) {
  const model = frame.model;
  const index = Math.min(state.vertex, model.vertices.length - 1);
  const before = model.vertices[index];
  const after = frame.camera[index];
  const screen = frame.screen[index];

  document.querySelector('#vBefore').textContent = `V${index} ${formatPoint(before)}`;
  document.querySelector('#vAfter').textContent = `${formatPoint(after)}, w = ${formatNumber(after.w)}`;
  document.querySelector('#vScreen').textContent = screen
    ? `(${formatNumber(screen.x)}, ${formatNumber(screen.y)})`
    : `невидима (z = ${formatNumber(after.z)} меньше near = ${formatNumber(state.near)})`;
  document.querySelector('#matrix').textContent = formatMatrix(frame.matrix);
}


// 7. Анимация и сброс

function wrapAngle(degrees) {
  return ((degrees + 180) % 360 + 360) % 360 - 180;
}

// Угол растёт только если вращение включено
function tick(dt) {
  if (!state.playing) {
    return;
  }
  state.ay = wrapAngle(state.ay + SPIN_SPEED * dt);
}

function resetState() {
  Object.assign(state, DEFAULTS, { playing: false });
  syncControls();
}

let lastTime = null;
function frameLoop(timestamp) {
  if (lastTime !== null) {
    tick((timestamp - lastTime) / 1000);
  }
  lastTime = timestamp;

  if (state.playing || needsRedraw) {
    needsRedraw = false;
    syncOutputs();
    draw();
  }
  requestAnimationFrame(frameLoop);
}

let needsRedraw = true;


// 8. Интерфейс

const ids = ['ax', 'ay', 'az', 'scale', 'tz', 'f'];
const messageElement = document.querySelector('#message');

function syncOutputs() {
  document.querySelector('#ay').value = state.ay;
  for (const id of ids) {
    const output = document.querySelector(`#${id}Out`);
    output.textContent = id === 'ax' || id === 'ay' || id === 'az'
      ? `${formatNumber(state[id])}°`
      : formatNumber(state[id]);
  }
}

function syncControls() {
  for (const id of ids) {
    document.querySelector(`#${id}`).value = state[id];
  }
  document.querySelector('#near').value = state.near;
  document.querySelector('#model').value = state.model;
  document.querySelector('#vertex').value = String(state.vertex);
  for (const radio of document.querySelectorAll('input[name="projection"]')) {
    radio.checked = radio.value === state.projection;
  }
  document.querySelector('#play').textContent = state.playing ? 'Пауза' : 'Пуск';
  messageElement.textContent = '';
  fillVertexOptions();
  needsRedraw = true;
}

function fillVertexOptions() {
  const select = document.querySelector('#vertex');
  const count = MODELS[state.model].vertices.length;
  select.innerHTML = '';
  for (let i = 0; i < count; i += 1) {
    const option = document.createElement('option');
    option.value = String(i);
    option.textContent = `V${i}`;
    select.appendChild(option);
  }
  if (state.vertex >= count) {
    state.vertex = 0;
  }
  select.value = String(state.vertex);
}

for (const id of ids) {
  document.querySelector(`#${id}`).addEventListener('input', (event) => {
    state[id] = Number(event.target.value);
    needsRedraw = true;
  });
}

document.querySelector('#near').addEventListener('input', (event) => {
  const value = Number(event.target.value);
  if (event.target.value.trim() === '' || !Number.isFinite(value) || value <= 0 || value > 1) {
    messageElement.textContent = 'near должен быть числом больше 0 и не больше 1';
    messageElement.classList.add('error');
    return;
  }
  messageElement.textContent = '';
  messageElement.classList.remove('error');
  state.near = value;
  needsRedraw = true;
});

document.querySelector('#model').addEventListener('change', (event) => {
  state.model = event.target.value;
  fillVertexOptions();
  needsRedraw = true;
});

document.querySelector('#vertex').addEventListener('change', (event) => {
  state.vertex = Number(event.target.value);
  needsRedraw = true;
});

for (const radio of document.querySelectorAll('input[name="projection"]')) {
  radio.addEventListener('change', () => {
    state.projection = radio.value;
    needsRedraw = true;
  });
}

document.querySelector('#play').addEventListener('click', () => {
  state.playing = !state.playing;
  document.querySelector('#play').textContent = state.playing ? 'Пауза' : 'Пуск';
  needsRedraw = true;
});

document.querySelector('#reset').addEventListener('click', () => {
  resetState();
});


// 9. Проверки

function near(a, b) {
  return Math.abs(a - b) < EPS;
}

function pointsNear(p, q) {
  return near(p.x, q.x) && near(p.y, q.y) && near(p.z, q.z);
}

function maxVertexDiff(m) {
  const vertices = MODELS.cube.vertices;
  let max = 0;
  for (const v of vertices) {
    const r = transform3D(m, v);
    max = Math.max(max, Math.abs(r.x - v.x), Math.abs(r.y - v.y), Math.abs(r.z - v.z));
  }
  return max;
}

function withState(changes, fn) {
  const saved = { ...state };
  Object.assign(state, DEFAULTS, { playing: false }, changes);
  try {
    return fn();
  } finally {
    Object.assign(state, saved);
    syncControls();
  }
}

function projectedWidth(params) {
  const frame = computeFrame(params);
  const xs = frame.screen.filter(Boolean).map((p) => p.x);
  return Math.max(...xs) - Math.min(...xs);
}

// Обязательные испытания (часть 6)
const TRIALS = [
  {
    name: 'Нулевая ротация, единичный масштаб: статический куб',
    run() {
      const params = { ...DEFAULTS };
      const frame = computeFrame(params);
      const matrixOk = maxVertexDiff(multiply4(translation3D(0, 0, -params.tz), frame.matrix)) < EPS;
      // Передняя грань (V4..V7) должна быть квадратом с центром в центре экрана
      const front = [4, 5, 6, 7].map((i) => frame.screen[i]);
      const xs = front.map((p) => p.x);
      const ys = front.map((p) => p.y);
      const w = Math.max(...xs) - Math.min(...xs);
      const h = Math.max(...ys) - Math.min(...ys);
      const centered = near((Math.max(...xs) + Math.min(...xs)) / 2, WIDTH / 2) && near((Math.max(...ys) + Math.min(...ys)) / 2, HEIGHT / 2);
      return {
        ok: matrixOk && near(w, h) && centered && frame.segments.length === 12,
        text: `M без переноса даёт исходные вершины; передняя грань ${formatNumber(w)} x ${formatNumber(h)} пикселей по центру экрана; нарисовано ${frame.segments.length} рёбер`
      };
    }
  },
  {
    name: 'Поворот вокруг каждой оси отдельно',
    run() {
      const x = transform3D(rotationX(90), { x: 0, y: 1, z: 0 });
      const y = transform3D(rotationY(90), { x: 1, y: 0, z: 0 });
      const z = transform3D(rotationZ(90), { x: 1, y: 0, z: 0 });
      const ok = pointsNear(x, { x: 0, y: 0, z: 1 }) && pointsNear(y, { x: 0, y: 0, z: -1 }) && pointsNear(z, { x: 0, y: 1, z: 0 });
      // То же через сцену: куб с одним ненулевым углом, длины рёбер сохраняются
      const lengthsKept = ['ax', 'ay', 'az'].every((axis) => {
        const matrix = buildModelMatrix({ ...DEFAULTS, [axis]: 37 });
        const cube = MODELS.cube;
        return cube.edges.every(([i, j]) => {
          const a = transform3D(matrix, cube.vertices[i]);
          const b = transform3D(matrix, cube.vertices[j]);
          return near(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z), 2);
        });
      });
      return {
        ok: ok && lengthsKept,
        text: `X 90: (0,1,0) -> ${formatPoint(x)}; Y 90: (1,0,0) -> ${formatPoint(y)}; Z 90: (1,0,0) -> ${formatPoint(z)}; при повороте на 37 градусов длины рёбер остаются 2`
      };
    }
  },
  {
    name: 'Поворот на 360 градусов возвращает ориентацию',
    run() {
      const diffs = [rotationX(360), rotationY(360), rotationZ(360)].map(maxVertexDiff);
      const combined = maxVertexDiff(multiply4(rotationZ(360), multiply4(rotationY(360), rotationX(360))));
      const max = Math.max(...diffs, combined);
      return { ok: max < EPS, text: `максимальное отклонение вершин ${max.toExponential(2)} (допуск ${EPS})` };
    }
  },
  {
    name: 'Две точки разной глубины: ортографическая и перспективная проекции',
    run() {
      const p1 = { x: 1, y: 1, z: 2 };
      const p2 = { x: 1, y: 1, z: 5 };
      const o1 = projectOrtho(p1, WIDTH, HEIGHT, ORTHO_PIXELS_PER_UNIT);
      const o2 = projectOrtho(p2, WIDTH, HEIGHT, ORTHO_PIXELS_PER_UNIT);
      const q1 = projectPerspective(p1, WIDTH, HEIGHT, 200);
      const q2 = projectPerspective(p2, WIDTH, HEIGHT, 200);
      const off = (p) => `(${formatNumber(p.x - WIDTH / 2)}, ${formatNumber(p.y - HEIGHT / 2)})`;
      const ok =
        near(o1.x, o2.x) && near(o1.y, o2.y) &&
        near(q1.x - WIDTH / 2, 100) && near(q1.y - HEIGHT / 2, -100) &&
        near(q2.x - WIDTH / 2, 40) && near(q2.y - HEIGHT / 2, -40);
      return {
        ok,
        text: `ортографическая: смещения ${off(o1)} и ${off(o2)} одинаковые; перспективная f = 200: ${off(q1)} для z = 2 и ${off(q2)} для z = 5`
      };
    }
  },
  {
    name: 'Увеличение расстояния уменьшает перспективное изображение (и уменьшение f тоже)',
    run() {
      const distances = [4, 6, 8, 12];
      const widths = distances.map((tz) => projectedWidth({ ...DEFAULTS, ay: 30, ax: 20, tz }));
      const byDistance = widths.every((w, i) => i === 0 || w < widths[i - 1]);

      const focals = [100, 200, 400];
      const byFocal = focals.map((f) => projectedWidth({ ...DEFAULTS, ay: 30, ax: 20, f }));
      const byFocalOk = byFocal.every((w, i) => i === 0 || w > byFocal[i - 1]);

      const orthoWidths = distances.map((tz) => projectedWidth({ ...DEFAULTS, ay: 30, ax: 20, tz, projection: 'ortho' }));
      const orthoSame = orthoWidths.every((w) => near(w, orthoWidths[0]));

      return {
        ok: byDistance && byFocalOk && orthoSame,
        text: `ширина при tz 4, 6, 8, 12: ${widths.map(formatNumber).join(', ')} пикселей; при f 100, 200, 400: ${byFocal.map(formatNumber).join(', ')}; ортографическая от tz не зависит (${formatNumber(orthoWidths[0])})`
      };
    }
  },
  {
    name: 'Приближение к ближней плоскости: нет NaN и бесконечных линий',
    run() {
      const distances = [5, 2, 1.5, 1.1, 1.0, 0.5, 0.2, 0.1, 0.05, 0];
      const poses = [[0, 0, 0], [30, 40, 10], [45, 45, 45], [90, 0, 0]];
      let checked = 0;
      let worst = 0;
      let bad = 0;

      for (const model of Object.keys(MODELS)) {
        for (const projection of ['perspective', 'ortho']) {
          for (const tz of distances) {
            for (const [ax, ay, az] of poses) {
              const params = { ...DEFAULTS, model, projection, tz, ax, ay, az };
              const frame = computeFrame(params);
              const bound = params.f * Math.sqrt(3) / params.near + WIDTH;
              for (const { a, b } of frame.segments) {
                for (const v of [a.x, a.y, b.x, b.y]) {
                  worst = Math.max(worst, Math.abs(v));
                  if (!Number.isFinite(v) || Math.abs(v) > bound) {
                    bad += 1;
                  }
                }
              }
              checked += 1;
            }
          }
        }
      }
      return {
        ok: bad === 0,
        text: `проверено ${checked} положений (2 модели, 2 проекции, tz от 5 до 0), плохих координат ${bad}, наибольшая по модулю ${formatNumber(worst)} пикселей`
      };
    }
  },
  {
    name: 'Пауза останавливает изменение углов',
    run() {
      return withState({}, () => {
        state.playing = false;
        const before = state.ay;
        tick(1);
        tick(0.5);
        const pausedOk = state.ay === before;

        state.playing = true;
        tick(1);
        const moved = near(state.ay, before + SPIN_SPEED);
        state.playing = false;
        const stop = state.ay;
        tick(2);
        return {
          ok: pausedOk && moved && state.ay === stop,
          text: `на паузе угол Y остался ${formatNumber(before)}; при пуске за 1 секунду стал ${formatNumber(stop)}; после новой паузы не меняется`
        };
      });
    }
  },
  {
    name: 'Сброс восстанавливает заданные значения',
    run() {
      return withState({}, () => {
        Object.assign(state, { ax: 77, ay: -40, az: 123, scale: 2.5, tz: 9, f: 600, near: 0.5, projection: 'ortho', model: 'pyramid', vertex: 3, playing: true });
        resetState();
        const keys = Object.keys(DEFAULTS);
        const same = keys.every((key) => state[key] === DEFAULTS[key]) && state.playing === false;
        return { ok: same, text: `после сброса: углы ${state.ax}, ${state.ay}, ${state.az}; масштаб ${state.scale}; tz ${state.tz}; f ${state.f}; near ${state.near}; проекция ${state.projection}; модель ${state.model}; пауза` };
      });
    }
  }
];

// Математические проверки (раздел 12)
const MATH_CHECKS = [
  {
    name: 'Единичная матрица не меняет точку',
    run() {
      const r = transform3D(identity4(), { x: 3, y: -2, z: 7 });
      return { ok: pointsNear(r, { x: 3, y: -2, z: 7 }) && r.w === 1, text: `(3, -2, 7) -> ${formatPoint(r)}` };
    }
  },
  {
    name: 'Перенос (1, 2, 3) на (4, -1, 2) даёт (5, 1, 5)',
    run() {
      const r = transform3D(translation3D(4, -1, 2), { x: 1, y: 2, z: 3 });
      return { ok: pointsNear(r, { x: 5, y: 1, z: 5 }), text: `получено ${formatPoint(r)}` };
    }
  },
  {
    name: 'Поворот (0, 1, 0) вокруг X на 90 градусов даёт (0, 0, 1)',
    run() {
      const r = transform3D(rotationX(90), { x: 0, y: 1, z: 0 });
      return { ok: pointsNear(r, { x: 0, y: 0, z: 1 }), text: `получено ${formatPoint(r)}` };
    }
  },
  {
    name: 'Поворот (1, 0, 0) вокруг Y на 90 градусов даёт (0, 0, -1)',
    run() {
      const r = transform3D(rotationY(90), { x: 1, y: 0, z: 0 });
      return { ok: pointsNear(r, { x: 0, y: 0, z: -1 }), text: `получено ${formatPoint(r)}` };
    }
  },
  {
    name: 'Поворот (1, 0, 0) вокруг Z на 90 градусов даёт (0, 1, 0)',
    run() {
      const r = transform3D(rotationZ(90), { x: 1, y: 0, z: 0 });
      return { ok: pointsNear(r, { x: 0, y: 1, z: 0 }), text: `получено ${formatPoint(r)}` };
    }
  },
  {
    name: 'Точка вдвое дальше имеет вдвое меньшие смещения от центра',
    run() {
      const near1 = projectPerspective({ x: 3, y: 2, z: 4 }, WIDTH, HEIGHT, 300);
      const far = projectPerspective({ x: 3, y: 2, z: 8 }, WIDTH, HEIGHT, 300);
      const dx1 = near1.x - WIDTH / 2;
      const dy1 = near1.y - HEIGHT / 2;
      const dx2 = far.x - WIDTH / 2;
      const dy2 = far.y - HEIGHT / 2;
      return { ok: near(dx2 * 2, dx1) && near(dy2 * 2, dy1), text: `z = 4: смещение (${formatNumber(dx1)}, ${formatNumber(dy1)}); z = 8: (${formatNumber(dx2)}, ${formatNumber(dy2)})` };
    }
  },
  {
    name: 'Ребро полностью за ближней плоскостью не рисуется',
    run() {
      const r = clipEdgeNear({ x: 0, y: 0, z: -3 }, { x: 1, y: 1, z: 0.05 }, 0.1);
      const frameCount = withState({ tz: -5 }, () => computeFrame(state).segments.length);
      return { ok: r === null && frameCount === 0, text: `clipEdgeNear вернула ${r === null ? 'null' : 'отрезок'}; куб с tz = -5 даёт ${frameCount} рёбер` };
    }
  },
  {
    name: 'Ребро, пересекающее ближнюю плоскость, обрезается',
    run() {
      const a = { x: 0, y: 0, z: -1 };
      const b = { x: 2, y: 0, z: 3 };
      const r = clipEdgeNear(a, b, 0.1);
      const cut = r && r[0];
      // t = (0.1 - (-1)) / (3 - (-1)) = 0.275, x = 0.55
      const ok = r && near(cut.z, 0.1) && near(cut.x, 0.55) && near(cut.y, 0) && pointsNear(r[1], b);
      return { ok, text: `A (0, 0, -1), B (2, 0, 3): новая точка ${cut ? formatPoint(cut) : 'нет'}, конец B сохранён` };
    }
  },
  {
    name: 'После сброса восстанавливается исходная ориентация модели',
    run() {
      return withState({ ax: 33, ay: 66, az: 99 }, () => {
        resetState();
        const matrix = buildModelMatrix(state);
        const expected = translation3D(0, 0, DEFAULTS.tz);
        const same = matrix.every((row, i) => row.every((value, j) => near(value, expected[i][j])));
        return { ok: same, text: 'матрица модели равна матрице переноса на tz, поворота нет' };
      });
    }
  }
];

function runList(list, bodyId) {
  const body = document.querySelector(bodyId);
  body.innerHTML = '';
  let passed = 0;

  list.forEach((test, index) => {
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

  return passed;
}

function runTests() {
  const trials = runList(TRIALS, '#trialBody');
  const maths = runList(MATH_CHECKS, '#mathBody');
  document.querySelector('#testSummary').textContent =
    `Испытания: ${trials} из ${TRIALS.length}. Математика: ${maths} из ${MATH_CHECKS.length}.`;
  needsRedraw = true;
}

document.querySelector('#runTests').addEventListener('click', runTests);


// 10. Запуск

fillVertexOptions();
syncControls();
requestAnimationFrame(frameLoop);
