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
    ],
    // Шесть четырёхугольных граней, порядок вершин задаёт наружную ориентацию
    faces: [
      { name: 'Грань z = -1', indices: [0, 3, 2, 1] },
      { name: 'Грань z = +1', indices: [4, 5, 6, 7] },
      { name: 'Грань y = -1', indices: [0, 1, 5, 4] },
      { name: 'Грань y = +1', indices: [3, 7, 6, 2] },
      { name: 'Грань x = -1', indices: [0, 4, 7, 3] },
      { name: 'Грань x = +1', indices: [1, 2, 6, 5] }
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
    ],
    // Четыре боковые треугольные грани и квадратное основание
    faces: [
      { name: 'Бок z = -1', indices: [0, 4, 1] },
      { name: 'Бок x = +1', indices: [1, 4, 2] },
      { name: 'Бок z = +1', indices: [2, 4, 3] },
      { name: 'Бок x = -1', indices: [3, 4, 0] },
      { name: 'Основание y = -1', indices: [0, 1, 2, 3] }
    ]
  }
};

// Из граней получаются треугольники: четырёхугольник [a, b, c, d] даёт [a, b, c] и [a, c, d]
function trianglesOfFaces(faces) {
  const result = [];
  faces.forEach((face, faceIndex) => {
    const [a, b, c, d] = face.indices;
    result.push({ indices: [a, b, c], face: faceIndex });
    if (face.indices.length === 4) {
      result.push({ indices: [a, c, d], face: faceIndex });
    }
  });
  return result;
}

Object.values(MODELS).forEach((model) => {
  model.triangles = trianglesOfFaces(model.faces);
  Object.freeze(model.triangles);
});

// Цвета граней по умолчанию (по одному на грань)
const DEFAULT_COLORS = {
  cube: ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#9b59b6', '#e67e22'],
  pyramid: ['#e74c3c', '#3498db', '#2ecc71', '#f1c40f', '#7f8c8d']
};

function cloneColors(colors) {
  return { cube: [...colors.cube], pyramid: [...colors.pyramid] };
}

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
  vertex: 0,
  mode: 'solid',      // 'solid' закрашенная модель, 'wire' каркас из ЛР8
  cull: false,        // отсечение обратных граней
  reverse: false,     // рисовать треугольники в обратном порядке (видимость от порядка зависеть не должна)
  shading: 'gouraud', // 'none' без освещения (ЛР9), 'flat', 'gouraud'
  normals: 'smooth',  // нормали вершин для Gouraud: 'hard' жёсткие грани, 'smooth' сглаженные
  ambient: 0.15,
  strength: 0.85,
  lx: 0.4, ly: 0.6, lz: -0.7,  // направление на источник в координатах камеры (отрицательный z это сторона камеры)
  face: 0             // грань для панели с числами
};

// Цвета лежат отдельно от DEFAULTS, чтобы правка цвета не меняла значения по умолчанию
const state = { ...DEFAULTS, playing: false, colors: cloneColors(DEFAULT_COLORS) };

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


// 5a. Закрашенная модель: треугольники, барицентрические веса, Z-буфер.
// Canvas здесь используется только для вывода готового кадра (putImageData).
// ctx.fill и ctx.fillRect для закраски граней не вызываются.

const TRI_EPS = 1e-9;
const BACKGROUND = [255, 255, 255];

// Удвоенная ориентированная площадь треугольника (a, b, p)
function edge(a, b, p) {
  return (b.x - a.x) * (p.y - a.y) -
         (b.y - a.y) * (p.x - a.x);
}

// Барицентрические веса точки p; null, если треугольник вырожден
function barycentric(a, b, c, p) {
  const area = edge(a, b, c);
  if (Math.abs(area) < 1e-12) return null;

  const wa = edge(b, c, p) / area;
  const wb = edge(c, a, p) / area;
  const wc = edge(a, b, p) / area;

  return { wa, wb, wc };
}

// Глубина в точке с весами. a, b, c содержат положительные глубины z в системе камеры,
// веса посчитаны по экранным проекциям вершин.
function depthAt(weights, a, b, c, perspective) {
  const { wa, wb, wc } = weights;

  if (!perspective) {
    return wa * a.z + wb * b.z + wc * c.z;
  }

  const invZ = wa / a.z + wb / b.z + wc / c.z;
  return 1 / invZ;
}

// Цветовой буфер: ImageData (RGBA, 4 байта на пиксель). Для тестов подходит любой объект {width, height, data}.
function putPixel(pixels, width, x, y, color) {
  const offset = 4 * (y * width + x);

  pixels[offset] = color[0];
  pixels[offset + 1] = color[1];
  pixels[offset + 2] = color[2];
  pixels[offset + 3] = 255;
}

function makeImage(width, height) {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

function makeDepth(width, height) {
  return new Float64Array(width * height);
}

// Перед каждым кадром: цветовой буфер заливается фоном, Z-буфер заполняется Infinity
function clearBuffers(image, depth) {
  const pixels = image.data;
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = BACKGROUND[0];
    pixels[i + 1] = BACKGROUND[1];
    pixels[i + 2] = BACKGROUND[2];
    pixels[i + 3] = 255;
  }
  depth.fill(Infinity);
}

// Растеризация одного треугольника. Вершины: экранные x, y и глубина z в системе камеры
// (до перспективного деления). Возвращает {candidates, passed}: сколько пикселей лежит внутри
// треугольника и сколько из них прошло проверку глубины (то есть записано в кадр).
// gouraud = false: все пиксели получают color. gouraud = true: color это базовый цвет грани, а вершины a, b, c
// несут intensity, и цвет пикселя это базовый цвет, умноженный на интерполированную интенсивность.
// bad считает пиксели, где интенсивность не удалось вычислить (конечное число не получено).
function rasterTriangle(a, b, c, color, image, depth, perspective, gouraud = false) {
  const result = { candidates: 0, passed: 0, bad: 0 };
  const width = image.width;
  const height = image.height;

  const coordinates = [a.x, a.y, b.x, b.y, c.x, c.y];
  if (!coordinates.every(Number.isFinite)) return result;

  // Вырожденный треугольник (вершины на одной прямой) не рисуется
  if (Math.abs(edge(a, b, c)) < 1e-12) return result;

  // Ограничивающий прямоугольник, обрезанный по границам буфера
  const left = Math.max(0, Math.floor(Math.min(a.x, b.x, c.x)));
  const right = Math.min(width - 1, Math.ceil(Math.max(a.x, b.x, c.x)));
  const top = Math.max(0, Math.floor(Math.min(a.y, b.y, c.y)));
  const bottom = Math.min(height - 1, Math.ceil(Math.max(a.y, b.y, c.y)));

  for (let y = top; y <= bottom; y += 1) {
    for (let x = left; x <= right; x += 1) {
      // Проверяется центр пикселя
      const weights = barycentric(a, b, c, { x: x + 0.5, y: y + 0.5 });
      if (!weights) return result;

      if (weights.wa < -TRI_EPS || weights.wb < -TRI_EPS || weights.wc < -TRI_EPS) {
        continue;
      }

      const z = depthAt(weights, a, b, c, perspective);
      if (!Number.isFinite(z) || z <= 0) continue;

      result.candidates += 1;

      const index = y * width + x;
      if (z < depth[index]) {
        let pixel = color;
        if (gouraud) {
          const brightness = intensityAt(weights, a, b, c, perspective);
          if (brightness === null || !Number.isFinite(brightness)) {
            result.bad += 1;
            continue;
          }
          pixel = shadeColor(color, brightness);
        }
        depth[index] = z;
        putPixel(image.data, width, x, y, pixel);
        result.passed += 1;
      }
    }
  }

  return result;
}

// Точка пересечения ребра A B с плоскостью z = near (координаты камеры)
function cutNear(a, b, near) {
  const t = (near - a.z) / (b.z - a.z);
  const point = {
    x: a.x + t * (b.x - a.x),
    y: a.y + t * (b.y - a.y),
    z: near
  };
  // Атрибут вершины (интенсивность) интерполируется тем же коэффициентом t
  if (a.intensity !== undefined && b.intensity !== undefined) {
    point.intensity = a.intensity + t * (b.intensity - a.intensity);
  }
  return point;
}

// Отсечение выпуклого многоугольника плоскостью z >= near
function clipPolygonNear(vertices, near) {
  const output = [];

  for (let i = 0; i < vertices.length; i += 1) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    const insideA = a.z >= near;
    const insideB = b.z >= near;

    if (insideA && insideB) {
      output.push(b);
    } else if (insideA && !insideB) {
      output.push(cutNear(a, b, near));
    } else if (!insideA && insideB) {
      output.push(cutNear(a, b, near), b);
    }
  }

  return output;
}

// Многоугольник из 3 или 4 вершин разбивается веером вокруг первой вершины
function triangulateFan(points) {
  const result = [];
  for (let i = 1; i + 1 < points.length; i += 1) {
    result.push([points[0], points[i], points[i + 1]]);
  }
  return result;
}

function cross(u, v) {
  return {
    x: u.y * v.z - u.z * v.y,
    y: u.z * v.x - u.x * v.z,
    z: u.x * v.y - u.y * v.x
  };
}

function normal(a, b, c) {
  const u = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  const v = { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z };
  return cross(u, v);
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

// 5b. Освещение: векторы, нормали, модель Ламберта

function sub(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

// Единичный вектор; для нулевого (вырожденного) вектора null
function normalize(v) {
  const d = Math.hypot(v.x, v.y, v.z);
  return d < 1e-12 ? null : { x: v.x / d, y: v.y / d, z: v.z / d };
}

// Нормаль треугольника в координатах камеры: normalize(u x v), u = B - A, v = C - A
function faceNormal(a, b, c) {
  return normalize(cross(sub(b, a), sub(c, a)));
}

// Диффузная часть: max(0, N . L). N и L нормализуются здесь же.
function diffuse(n, l) {
  const nn = n && normalize(n);
  const ll = l && normalize(l);
  if (!nn || !ll) return 0;
  return Math.max(0, dot(nn, ll));
}

// intensity = clamp(ambient + strength * diffuse, 0, 1). Если нормаль или свет вырождены, остаётся ambient.
function lambert(n, l, ambient = 0.15, strength = 0.85) {
  return Math.max(0, Math.min(1, ambient + strength * diffuse(n, l)));
}

function shadeColor(rgb, intensity) {
  return rgb.map((v) => Math.round(Math.max(0, Math.min(255, v * intensity))));
}

// Направление ОТ поверхности К источнику в координатах камеры. Не зависит от углов модели:
// свет закреплён за камерой и не вращается вместе с объектом.
function lightDirection(p) {
  return normalize({ x: p.lx, y: p.ly, z: p.lz });
}

// Нормали вершин усреднением нормалей соседних треугольников с весом площади (как в задании):
// векторное произведение треугольника не нормализуется, его длина равна удвоенной площади,
// и оно добавляется всем трём вершинам треугольника; сумма нормализуется.
function averagedNormals(vertices, triangles) {
  const sums = vertices.map(() => ({ x: 0, y: 0, z: 0 }));
  for (const { indices: [ia, ib, ic] } of triangles) {
    const n = cross(sub(vertices[ib], vertices[ia]), sub(vertices[ic], vertices[ia]));
    for (const id of [ia, ib, ic]) {
      sums[id].x += n.x; sums[id].y += n.y; sums[id].z += n.z;
    }
  }
  return sums.map(normalize);
}

// Интенсивность в пикселе по весам из barycentric(). a, b, c хранят глубину z и intensity вершин.
// Ортография: линейно. Перспектива: поправка 1/z. Если знаменатель не положителен, null.
function intensityAt(w, a, b, c, perspective) {
  if (!perspective) {
    return w.wa * a.intensity + w.wb * b.intensity + w.wc * c.intensity;
  }
  const den = w.wa / a.z + w.wb / b.z + w.wc / c.z;
  if (den <= 0) return null;
  return (w.wa * a.intensity / a.z + w.wb * b.intensity / b.z + w.wc * c.intensity / c.z) / den;
}

// Лицевая грань: нормаль (по порядку вершин) направлена к камере.
// В перспективе к камере ведёт вектор -a (камера в начале координат), в ортографической проекции
// лучи параллельны оси Z, поэтому направление на камеру (0, 0, -1).
function frontFacing(a, b, c, perspective = true) {
  const n = normal(a, b, c);
  const toCamera = perspective ? { x: -a.x, y: -a.y, z: -a.z } : { x: 0, y: 0, z: -1 };
  return dot(n, toCamera) > 1e-10;
}

function hexToRgb(hex) {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

// Строит кадр закрашенной модели в переданные буферы.
// Конвейер: вершины, матрица модели, отбраковка обратных граней (по желанию), отсечение по near,
// проекция, растеризация с проверкой Z-буфера.
function renderScene(p, image, depth) {
  clearBuffers(image, depth);

  const model = MODELS[p.model];
  const perspective = p.projection === 'perspective';
  const matrix = buildModelMatrix(p);
  const camera = model.vertices.map((v) => transform3D(matrix, v));
  const palette = (p.colors || DEFAULT_COLORS)[p.model].map(hexToRgb);

  const shading = p.shading || 'none';           // 'none' без освещения, 'flat', 'gouraud'
  const lit = shading !== 'none';
  const gouraud = shading === 'gouraud';
  const light = lit ? lightDirection(p) : null;   // null, если вектор света нулевой: остаётся ambient
  const smooth = gouraud && p.normals === 'smooth';
  const vertexNormals = smooth ? averagedNormals(camera, model.triangles) : null;

  const stats = {
    modelTriangles: model.triangles.length,
    culled: 0,        // отброшено как обратные грани
    degenerate: 0,    // вырожденные (нулевая нормаль), пропущены при освещении
    clippedAway: 0,   // целиком за ближней плоскостью
    sent: 0,          // передано в растеризатор после отсечения и триангуляции
    candidates: 0,    // пикселей внутри треугольников
    passed: 0,        // из них прошло проверку глубины (записано в кадр)
    bad: 0            // пикселей с невычисляемой интенсивностью
  };

  const list = p.reverse ? [...model.triangles].reverse() : model.triangles;

  for (const triangle of list) {
    const [ia, ib, ic] = triangle.indices;
    const a = camera[ia];
    const b = camera[ib];
    const c = camera[ic];

    // Проверка ориентации по исходному треугольнику, до отсечения
    if (p.cull && !frontFacing(a, b, c, perspective)) {
      stats.culled += 1;
      continue;
    }

    // Нормаль треугольника в координатах камеры; вырожденный треугольник при освещении пропускается
    const n = lit ? faceNormal(a, b, c) : null;
    if (lit && !n) {
      stats.degenerate += 1;
      continue;
    }

    // В Gouraud каждая вершина получает интенсивность до отсечения, отсечение интерполирует её
    let source = [a, b, c];
    if (gouraud) {
      source = source.map((v, k) => {
        const vertexNormal = smooth ? vertexNormals[triangle.indices[k]] : n;
        return { x: v.x, y: v.y, z: v.z, intensity: lambert(vertexNormal, light, p.ambient, p.strength) };
      });
    }

    const polygon = clipPolygonNear(source, p.near);
    if (polygon.length < 3) {
      stats.clippedAway += 1;
      continue;
    }

    let color = palette[triangle.face];
    if (shading === 'flat') {
      color = shadeColor(color, lambert(n, light, p.ambient, p.strength));
    }

    for (const part of triangulateFan(polygon)) {
      const screen = part.map((v) => {
        const s = projectPoint(v, p);
        return { x: s.x, y: s.y, z: v.z, intensity: v.intensity };
      });
      const r = rasterTriangle(screen[0], screen[1], screen[2], color, image, depth, perspective, gouraud);
      stats.sent += 1;
      stats.candidates += r.candidates;
      stats.passed += r.passed;
      stats.bad += r.bad;
    }
  }

  return stats;
}

// Буферы кадра, которые видит пользователь
const frameImage = ctx.createImageData(WIDTH, HEIGHT);
const frameDepth = makeDepth(WIDTH, HEIGHT);


// 6. Отрисовка. Canvas только рисует уже посчитанные двумерные линии.

// Каркасный режим из ЛР8: линии через Canvas
function drawWire(frame) {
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
}

// Закрашенный режим: кадр собирается в ImageData и выводится одним putImageData
function drawSolid() {
  const stats = renderScene(state, frameImage, frameDepth);
  ctx.putImageData(frameImage, 0, 0);
  return stats;
}

function draw() {
  const frame = computeFrame(state);

  if (state.mode === 'solid') {
    updateDiagnostics(drawSolid());
  } else {
    drawWire(frame);
    updateDiagnostics(null);
  }

  updateInfo(frame);
  updateLightInfo(frame);
}

function updateDiagnostics(stats) {
  const element = document.querySelector('#diagnostics');
  if (!stats) {
    element.textContent = 'Каркасный режим: треугольники и Z-буфер не используются. Нарисовано рёбер: ' +
      computeFrame(state).segments.length + '.';
    return;
  }
  element.textContent =
    `Треугольников в модели: ${stats.modelTriangles}. Отброшено как обратные: ${stats.culled}. ` +
    `Целиком за near: ${stats.clippedAway}. После отсечения передано в растеризатор: ${stats.sent}. ` +
    `Пикселей внутри треугольников: ${stats.candidates}. Прошло проверку глубины (записано в кадр): ${stats.passed}.`;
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


// Числа освещения для выбранной грани и вершины (все значения считаются теми же функциями, что и кадр)
function fmt(v) {
  return formatNumber(v);
}

function updateLightInfo(frame) {
  const model = frame.model;
  const faceIndex = Math.min(state.face, model.faces.length - 1);
  const face = model.faces[faceIndex];
  const [ia, ib, ic] = face.indices;
  const n = faceNormal(frame.camera[ia], frame.camera[ib], frame.camera[ic]);
  const l = lightDirection(state);
  const base = hexToRgb(state.colors[state.model][faceIndex]);
  const set = (id, text) => { document.querySelector(id).textContent = text; };

  if (!n) {
    set('#fNormal', 'вырожденная грань, нормали нет');
  } else {
    set('#fNormal', `(${fmt(n.x)}, ${fmt(n.y)}, ${fmt(n.z)})`);
  }
  set('#fLight', l ? `(${fmt(l.x)}, ${fmt(l.y)}, ${fmt(l.z)})` : 'нулевой вектор, остаётся только ambient');
  const nl = n && l ? dot(n, l) : 0;
  const intensity = lambert(n, l, state.ambient, state.strength);
  set('#fDot', `${fmt(nl)}${nl < 0 ? ' (грань отвёрнута от света, диффузная часть 0)' : ''}`);
  set('#fDiffuse', fmt(diffuse(n, l)));
  set('#fIntensity', `${fmt(state.ambient)} + ${fmt(state.strength)} * ${fmt(diffuse(n, l))} = ${fmt(intensity)}`);
  set('#fBase', `(${base.join(', ')})`);
  set('#fRgb', `(${shadeColor(base, intensity).join(', ')})`);

  // Нормаль и интенсивность выбранной вершины (сглаженная: усреднение нормалей соседних треугольников с весом площади)
  const vi = Math.min(state.vertex, model.vertices.length - 1);
  const vn = averagedNormals(frame.camera, model.triangles)[vi];
  set('#vNormal', vn ? `V${vi}: (${fmt(vn.x)}, ${fmt(vn.y)}, ${fmt(vn.z)}), интенсивность ${fmt(lambert(vn, l, state.ambient, state.strength))}` : 'нет');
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
  Object.assign(state, DEFAULTS, { playing: false, colors: cloneColors(DEFAULT_COLORS) });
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

const ids = ['ax', 'ay', 'az', 'scale', 'tz', 'f', 'ambient', 'strength', 'lx', 'ly', 'lz'];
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
  for (const radio of document.querySelectorAll('input[name="mode"]')) {
    radio.checked = radio.value === state.mode;
  }
  for (const radio of document.querySelectorAll('input[name="shading"]')) {
    radio.checked = radio.value === state.shading;
  }
  for (const radio of document.querySelectorAll('input[name="normals"]')) {
    radio.checked = radio.value === state.normals;
  }
  document.querySelector('#cull').checked = state.cull;
  document.querySelector('#reverse').checked = state.reverse;
  document.querySelector('#play').textContent = state.playing ? 'Пауза' : 'Пуск';
  messageElement.textContent = '';
  fillVertexOptions();
  fillFaceOptions();
  fillColorInputs();
  needsRedraw = true;
}

// Для каждой грани текущей модели свой выбор цвета
function fillColorInputs() {
  const box = document.querySelector('#colors');
  box.innerHTML = '';
  MODELS[state.model].faces.forEach((face, index) => {
    const label = document.createElement('label');
    label.textContent = face.name + ' ';
    const input = document.createElement('input');
    input.type = 'color';
    input.value = state.colors[state.model][index];
    input.addEventListener('input', () => {
      state.colors[state.model][index] = input.value;
      needsRedraw = true;
    });
    label.appendChild(input);
    box.appendChild(label);
  });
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

function fillFaceOptions() {
  const select = document.querySelector('#face');
  const faces = MODELS[state.model].faces;
  select.innerHTML = '';
  faces.forEach((face, i) => {
    const option = document.createElement('option');
    option.value = String(i);
    option.textContent = face.name;
    select.appendChild(option);
  });
  if (state.face >= faces.length) {
    state.face = 0;
  }
  select.value = String(state.face);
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
  fillFaceOptions();
  fillColorInputs();
  needsRedraw = true;
});

for (const radio of document.querySelectorAll('input[name="mode"]')) {
  radio.addEventListener('change', () => {
    state.mode = radio.value;
    needsRedraw = true;
  });
}

for (const name of ['shading', 'normals']) {
  for (const radio of document.querySelectorAll(`input[name="${name}"]`)) {
    radio.addEventListener('change', () => {
      state[name] = radio.value;
      needsRedraw = true;
    });
  }
}

document.querySelector('#face').addEventListener('change', (event) => {
  state.face = Number(event.target.value);
  needsRedraw = true;
});

document.querySelector('#cull').addEventListener('change', (event) => {
  state.cull = event.target.checked;
  needsRedraw = true;
});

document.querySelector('#reverse').addEventListener('change', (event) => {
  state.reverse = event.target.checked;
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

// Проверки занятия 9 выполняются без освещения: цвета граней сравниваются с палитрой
const BASE = { ...DEFAULTS, shading: 'none' };

// 9a. Проверки закрашенной модели (раздел 13 задания 9)

function diffImages(a, b) {
  let count = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    if (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2]) {
      count += 1;
    }
  }
  return count;
}

// Сравнение двух кадров с учётом Z-буферов. Отличающийся пиксель считается настоящим расхождением,
// если глубина в нём в двух кадрах разная. Если глубины совпали (различие меньше 1e-9), две поверхности
// в этом пикселе равноудалены: такое бывает, когда центр пикселя лежит точно на общем ребре граней,
// и тогда побеждает та, что нарисована первой (проверка z < depth строгая).
const TIE_DEPTH = 1e-9;

function diffDetailed(imageA, depthA, imageB, depthB) {
  let ties = 0;
  let real = 0;
  for (let i = 0; i < depthA.length; i += 1) {
    const o = 4 * i;
    const colorsDiffer = imageA.data[o] !== imageB.data[o] || imageA.data[o + 1] !== imageB.data[o + 1] || imageA.data[o + 2] !== imageB.data[o + 2];
    if (!colorsDiffer) continue;
    const da = depthA[i];
    const db = depthB[i];
    if (da === db || Math.abs(da - db) < TIE_DEPTH) ties += 1; else real += 1;
  }
  return { ties, real };
}

function countPainted(image) {
  let count = 0;
  for (let i = 0; i < image.data.length; i += 4) {
    if (image.data[i] !== BACKGROUND[0] || image.data[i + 1] !== BACKGROUND[1] || image.data[i + 2] !== BACKGROUND[2]) {
      count += 1;
    }
  }
  return count;
}

function newBuffers() {
  const image = makeImage(WIDTH, HEIGHT);
  const depth = makeDepth(WIDTH, HEIGHT);
  clearBuffers(image, depth);
  return { image, depth };
}

function pixelRgb(image, x, y) {
  const o = 4 * (y * image.width + x);
  return [image.data[o], image.data[o + 1], image.data[o + 2]];
}

function sameRgb(p, q) {
  return p[0] === q[0] && p[1] === q[1] && p[2] === q[2];
}

// Независимый подсчёт: сколько центров пикселей лежит внутри треугольника (через знаки векторных
// произведений, без барицентрических весов), с обрезкой по размеру буфера
function countCentersInside(a, b, c, width, height) {
  let count = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      const d1 = (px - b.x) * (a.y - b.y) - (a.x - b.x) * (py - b.y);
      const d2 = (px - c.x) * (b.y - c.y) - (b.x - c.x) * (py - c.y);
      const d3 = (px - a.x) * (c.y - a.y) - (c.x - a.x) * (py - a.y);
      const hasNegative = d1 < -1e-9 || d2 < -1e-9 || d3 < -1e-9;
      const hasPositive = d1 > 1e-9 || d2 > 1e-9 || d3 > 1e-9;
      if (!(hasNegative && hasPositive)) {
        count += 1;
      }
    }
  }
  return count;
}

// Независимая трассировка лучей: цвет видимой грани для пикселя (px, py) по ближайшему пересечению
// луча с треугольниками модели (Мёллер-Трамбор), глубина это координата z точки пересечения.
function referenceFace(camera, model, p, px, py) {
  const perspective = p.projection === 'perspective';
  const sx = px + 0.5 - WIDTH / 2;
  const sy = -(py + 0.5 - HEIGHT / 2);
  const origin = perspective ? { x: 0, y: 0, z: 0 } : { x: sx / ORTHO_PIXELS_PER_UNIT, y: sy / ORTHO_PIXELS_PER_UNIT, z: 0 };
  const dir = perspective ? { x: sx / p.f, y: sy / p.f, z: 1 } : { x: 0, y: 0, z: 1 };

  const hits = [];
  for (const triangle of model.triangles) {
    const a = camera[triangle.indices[0]];
    const b = camera[triangle.indices[1]];
    const c = camera[triangle.indices[2]];
    const e1 = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
    const e2 = { x: c.x - a.x, y: c.y - a.y, z: c.z - a.z };
    const h = cross(dir, e2);
    const det = dot(e1, h);
    if (Math.abs(det) < 1e-12) continue;
    const s = { x: origin.x - a.x, y: origin.y - a.y, z: origin.z - a.z };
    const u = dot(s, h) / det;
    if (u < 0 || u > 1) continue;
    const q = cross(s, e1);
    const v = dot(dir, q) / det;
    if (v < 0 || u + v > 1) continue;
    const t = dot(e2, q) / det;
    const z = origin.z + t * dir.z;
    if (z >= p.near) hits.push({ z, face: triangle.face, triangle, u, v });
  }
  if (hits.length === 0) return { face: -1, tied: [], tiedHits: [] };
  const best = Math.min(...hits.map((hit) => hit.z));
  // Грани, до которых расстояние совпадает с ближайшим (равноудалённые поверхности на общем ребре)
  const tiedHits = hits.filter((hit) => hit.z <= best + TIE_DEPTH);
  const tied = tiedHits.map((hit) => hit.face);
  return { face: tied[0], tied, tiedHits };
}

// Сколько пикселей кадра отличается от трассировки лучей. Не считаются расхождением пиксели, где
// цвет совпал с одной из равноудалённых граней (ties) и где центр пикселя лежит на границе
// треугольника в пределах 1e-6 (boundary): растеризатор включает границу (допуск eps), а трассировка
// на границе может её не засчитать из-за ошибок округления.
//
// colorOfHit(hit) задаёт ожидаемый цвет по попаданию луча (hit.face, hit.triangle, hit.u, hit.v);
// по умолчанию это цвет грани из палитры. tolerance допускает отличие каналов на единицу из-за округления.
// fast = true ограничивает просмотр прямоугольником закрашенных пикселей и проекций вершин (плюс запас 3 пикселя):
// вне него кадр фоновый по определению. Нужен только чтобы проверки освещения укладывались в разумное время.
function mismatchWithReference(p, colorOfHit = null, tolerance = 0, fast = false) {
  const { image, depth } = newBuffers();
  renderScene(p, image, depth);
  const model = MODELS[p.model];
  const camera = model.vertices.map((v) => transform3D(buildModelMatrix(p), v));
  const palette = (p.colors || DEFAULT_COLORS)[p.model].map(hexToRgb);
  const expectedOf = colorOfHit || ((hit) => palette[hit.face]);
  const closeRgb = (x, y) => Math.max(Math.abs(x[0] - y[0]), Math.abs(x[1] - y[1]), Math.abs(x[2] - y[2])) <= tolerance;
  // Экранные проекции треугольников, целиком лежащих перед камерой, для проверки "центр пикселя на границе"
  const screenTriangles = [];
  for (const triangle of model.triangles) {
    const vs = triangle.indices.map((i) => camera[i]);
    if (vs.every((v) => v.z >= p.near)) {
      screenTriangles.push(vs.map((v) => projectPoint(v, p)));
    }
  }
  const onBoundary = (x, y) => screenTriangles.some(([a, b, c]) => {
    const w = barycentric(a, b, c, { x: x + 0.5, y: y + 0.5 });
    if (!w) return false;
    const values = [w.wa, w.wb, w.wc];
    return values.every((v) => v >= -1e-6) && values.some((v) => Math.abs(v) <= 1e-6);
  });

  let x0 = 0;
  let x1 = WIDTH - 1;
  let y0 = 0;
  let y1 = HEIGHT - 1;
  if (fast) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    const grow = (x, y) => {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    };
    for (let y = 0; y < HEIGHT; y += 1) {
      for (let x = 0; x < WIDTH; x += 1) {
        const o = 4 * (y * WIDTH + x);
        if (image.data[o] !== BACKGROUND[0] || image.data[o + 1] !== BACKGROUND[1] || image.data[o + 2] !== BACKGROUND[2]) {
          grow(x, y);
        }
      }
    }
    for (const v of camera) {
      if (v.z >= p.near) {
        const s2 = projectPoint(v, p);
        grow(Math.round(s2.x), Math.round(s2.y));
      }
    }
    if (minX <= maxX) {
      x0 = Math.max(0, minX - 3);
      x1 = Math.min(WIDTH - 1, maxX + 3);
      y0 = Math.max(0, minY - 3);
      y1 = Math.min(HEIGHT - 1, maxY + 3);
    }
  }

  let mismatches = 0;
  let ties = 0;
  let boundary = 0;
  let maxDiff = 0;
  for (let y = y0; y <= y1; y += 1) {
    for (let x = x0; x <= x1; x += 1) {
      const ref = referenceFace(camera, model, p, x, y);
      const actual = pixelRgb(image, x, y);
      const expected = ref.face < 0 ? BACKGROUND : expectedOf(ref.tiedHits[0]);
      if (closeRgb(actual, expected)) {
        maxDiff = Math.max(maxDiff, Math.abs(actual[0] - expected[0]), Math.abs(actual[1] - expected[1]), Math.abs(actual[2] - expected[2]));
        continue;
      }
      if (ref.tied.length > 1 && ref.tiedHits.some((hit) => closeRgb(actual, expectedOf(hit)))) {
        ties += 1;
      } else if (onBoundary(x, y)) {
        boundary += 1;
      } else {
        mismatches += 1;
      }
    }
  }
  return { mismatches, ties, boundary, maxDiff, painted: countPainted(image) };
}

const POSES = [
  { ax: 0, ay: 0, az: 0 },
  { ax: 30, ay: 40, az: 0 },
  { ax: 20, ay: 200, az: 15 },
  { ax: -50, ay: 75, az: 33 },
  { ax: 123, ay: -37, az: 64 },
  { ax: 10, ay: 10, az: 10 }
];

const RED = [231, 76, 60];
const BLUE = [52, 152, 219];

function flatTriangle(points, z) {
  return points.map(([x, y]) => ({ x, y, z }));
}

const SOLID_TRIALS = [
  {
    name: 'Треугольник внутри Canvas заполняется',
    run() {
      const { image, depth } = newBuffers();
      const a = { x: 40, y: 30, z: 5 };
      const b = { x: 170, y: 50, z: 5 };
      const c = { x: 90, y: 150, z: 5 };
      const r = rasterTriangle(a, b, c, RED, image, depth, false);
      const painted = countPainted(image);
      const inside = countCentersInside(a, b, c, WIDTH, HEIGHT);
      const area = Math.abs(edge(a, b, c)) / 2;
      const centerOk = sameRgb(pixelRgb(image, 100, 70), RED) && sameRgb(pixelRgb(image, 5, 5), BACKGROUND);
      return {
        ok: painted === inside && r.passed === painted && centerOk && Math.abs(painted - area) < 100,
        text: `закрашено ${painted} пикселей; независимый подсчёт центров внутри ${inside}; площадь по формуле ${formatNumber(area)}; пиксель (100, 70) красный, (5, 5) фон`
      };
    }
  },
  {
    name: 'Вырожденный треугольник не рисуется',
    run() {
      const { image, depth } = newBuffers();
      const line = rasterTriangle({ x: 10, y: 10, z: 5 }, { x: 50, y: 50, z: 5 }, { x: 90, y: 90, z: 5 }, RED, image, depth, false);
      const point = rasterTriangle({ x: 20, y: 20, z: 5 }, { x: 20, y: 20, z: 5 }, { x: 20, y: 20, z: 5 }, RED, image, depth, true);
      const painted = countPainted(image);
      const depthUntouched = depth.every((value) => value === Infinity);
      return {
        ok: painted === 0 && line.candidates === 0 && point.candidates === 0 && depthUntouched,
        text: `вершины на одной прямой: ${line.candidates} кандидатов; три совпадающие точки: ${point.candidates}; закрашено ${painted} пикселей, Z-буфер не тронут`
      };
    }
  },
  {
    name: 'Треугольник за краями Canvas не пишет за границы буфера',
    run() {
      const { image, depth } = newBuffers();
      const imageLength = image.data.length;
      const depthLength = depth.length;
      const a = { x: -50, y: -30, z: 4 };
      const b = { x: 700, y: 100, z: 4 };
      const c = { x: 300, y: 600, z: 4 };
      let error = null;
      let r = null;
      try {
        r = rasterTriangle(a, b, c, BLUE, image, depth, true);
      } catch (e) {
        error = e;
      }
      const painted = countPainted(image);
      const inside = countCentersInside(a, b, c, WIDTH, HEIGHT);
      const outside = rasterTriangle({ x: 1000, y: 1000, z: 4 }, { x: 1100, y: 1000, z: 4 }, { x: 1050, y: 1100, z: 4 }, BLUE, image, depth, true);
      const sizesOk = image.data.length === imageLength && depth.length === depthLength;
      return {
        ok: !error && painted === inside && sizesOk && outside.candidates === 0,
        text: `без исключений; закрашено ${painted} пикселей, независимый подсчёт центров внутри Canvas ${inside}; размеры буферов не изменились; треугольник целиком вне Canvas: ${outside.candidates} пикселей`
      };
    }
  },
  {
    name: 'Два перекрывающихся треугольника: порядок рисования не влияет',
    run() {
      const redTriangle = flatTriangle([[100, 100], [320, 130], [190, 320]], 3);
      const blueTriangle = flatTriangle([[160, 90], [360, 220], [120, 290]], 6);
      const draw2 = (first, second, perspective, useDepth) => {
        const { image, depth } = newBuffers();
        for (const [triangle, color] of [first, second]) {
          if (!useDepth) depth.fill(Infinity);
          rasterTriangle(triangle[0], triangle[1], triangle[2], color, image, depth, perspective);
        }
        return image;
      };
      const parts = [];
      let allOk = true;
      for (const perspective of [false, true]) {
        const ab = draw2([redTriangle, RED], [blueTriangle, BLUE], perspective, true);
        const ba = draw2([blueTriangle, BLUE], [redTriangle, RED], perspective, true);
        const different = diffImages(ab, ba);
        // Для сравнения: рисование без проверки глубины зависит от порядка
        const painterAb = draw2([redTriangle, RED], [blueTriangle, BLUE], perspective, false);
        const painterBa = draw2([blueTriangle, BLUE], [redTriangle, RED], perspective, false);
        const painterDifferent = diffImages(painterAb, painterBa);
        const probe = pixelRgb(ab, 200, 180);
        const probeOk = sameRgb(probe, RED) && sameRgb(pixelRgb(ba, 200, 180), RED);
        allOk = allOk && different === 0 && probeOk && painterDifferent > 0;
        parts.push(`${perspective ? 'перспектива' : 'ортография'}: пикселей с разным цветом при двух порядках ${different}, без Z-буфера ${painterDifferent}, в общей области (200, 180) красный (z = 3) закрывает синий (z = 6)`);
      }
      return { ok: allOk, text: parts.join('; ') };
    }
  },
  {
    name: 'Ортографическая проекция: ближний треугольник закрывает дальний',
    run() {
      // Наклонный треугольник пересекает плоский: граница видимости проходит внутри перекрытия.
      // Глубина в ортографической проекции линейна по x и y, плоскость z = k*x + m*y + n
      // находится из трёх вершин независимо от барицентрических весов.
      const slanted = [{ x: 100, y: 100, z: 2 }, { x: 400, y: 150, z: 8 }, { x: 200, y: 380, z: 5 }];
      const flat = flatTriangle([[150, 80], [420, 300], [130, 360]], 5);
      const plane = (t) => {
        const [p1, p2, p3] = t;
        const n = cross({ x: p2.x - p1.x, y: p2.y - p1.y, z: p2.z - p1.z }, { x: p3.x - p1.x, y: p3.y - p1.y, z: p3.z - p1.z });
        return (x, y) => p1.z - (n.x * (x - p1.x) + n.y * (y - p1.y)) / n.z;
      };
      const zSlanted = plane(slanted);
      const zFlat = plane(flat);
      const render = (order) => {
        const { image, depth } = newBuffers();
        for (const [t, color] of order) rasterTriangle(t[0], t[1], t[2], color, image, depth, false);
        return image;
      };
      const one = render([[slanted, RED], [flat, BLUE]]);
      const two = render([[flat, BLUE], [slanted, RED]]);

      let overlap = 0;
      let wrong = 0;
      let redWins = 0;
      let blueWins = 0;
      for (let y = 0; y < HEIGHT; y += 1) {
        for (let x = 0; x < WIDTH; x += 1) {
          const px = { x: x + 0.5, y: y + 0.5 };
          const wa = barycentric(slanted[0], slanted[1], slanted[2], px);
          const wb = barycentric(flat[0], flat[1], flat[2], px);
          const inSlanted = wa.wa >= 0 && wa.wb >= 0 && wa.wc >= 0;
          const inFlat = wb.wa >= 0 && wb.wb >= 0 && wb.wc >= 0;
          if (inSlanted && inFlat) {
            const z1 = zSlanted(px.x, px.y);
            const z2 = zFlat(px.x, px.y);
            if (Math.abs(z1 - z2) < 1e-6) continue; // граница пересечения плоскостей
            overlap += 1;
            const expected = z1 < z2 ? RED : BLUE;
            if (z1 < z2) redWins += 1; else blueWins += 1;
            if (!sameRgb(pixelRgb(one, x, y), expected)) wrong += 1;
          }
        }
      }
      const orderDiff = diffImages(one, two);
      return {
        ok: wrong === 0 && orderDiff === 0 && redWins > 0 && blueWins > 0,
        text: `в области перекрытия ${overlap} пикселей: ближе наклонный в ${redWins}, плоский в ${blueWins}; цвет не совпал с ожидаемым по плоскостям в ${wrong}; при смене порядка отличается ${orderDiff} пикселей`
      };
    }
  },
  {
    name: 'Перспектива: глубина через 1/z совпадает с точной, линейная по z нет',
    run() {
      const f = 250;
      const P = [{ x: -1, y: -1, z: 3 }, { x: 2.5, y: -1, z: 7 }, { x: 0, y: 2, z: 4 }];
      const screen = P.map((v) => ({ x: WIDTH / 2 + f * v.x / v.z, y: HEIGHT / 2 - f * v.y / v.z, z: v.z }));
      const { image, depth } = newBuffers();
      rasterTriangle(screen[0], screen[1], screen[2], RED, image, depth, true);

      // Точная глубина: пересечение луча через центр пикселя с плоскостью треугольника
      const n = normal(P[0], P[1], P[2]);
      const d0 = dot(n, P[0]);
      let checked = 0;
      let maxErrorInv = 0;
      let maxErrorLinear = 0;
      for (let y = 0; y < HEIGHT; y += 1) {
        for (let x = 0; x < WIDTH; x += 1) {
          const z = depth[y * WIDTH + x];
          if (z === Infinity) continue;
          const dir = { x: (x + 0.5 - WIDTH / 2) / f, y: -(y + 0.5 - HEIGHT / 2) / f, z: 1 };
          const exact = d0 / dot(n, dir);
          const w = barycentric(screen[0], screen[1], screen[2], { x: x + 0.5, y: y + 0.5 });
          const linear = w.wa * P[0].z + w.wb * P[1].z + w.wc * P[2].z;
          maxErrorInv = Math.max(maxErrorInv, Math.abs(z - exact));
          maxErrorLinear = Math.max(maxErrorLinear, Math.abs(linear - exact));
          checked += 1;
        }
      }
      return {
        ok: checked > 1000 && maxErrorInv < 1e-9 && maxErrorLinear > 0.01,
        text: `проверено ${checked} пикселей; наибольшее отличие глубины в Z-буфере от точной ${maxErrorInv.toExponential(2)}; у линейной интерполяции z по экранным весам ${formatNumber(maxErrorLinear)}`
      };
    }
  },
  {
    name: 'Треугольник с вершиной за near отсекается правильно',
    run() {
      const A = { x: 0, y: 0, z: -1 };
      const B = { x: 2, y: 0, z: 3 };
      const C = { x: 0, y: 2, z: 3 };
      const polygon = clipPolygonNear([A, B, C], 0.1);
      const expected = [{ x: 0.55, y: 0, z: 0.1 }, B, C, { x: 0, y: 0.55, z: 0.1 }];
      const shapeOk = polygon.length === 4 && polygon.every((v, i) => pointsNear(v, expected[i]));
      const fan = triangulateFan(polygon);
      const allInFront = polygon.every((v) => v.z >= 0.1 - EPS);
      const none = clipPolygonNear([{ x: 0, y: 0, z: -1 }, { x: 1, y: 0, z: -2 }, { x: 0, y: 1, z: 0 }], 0.1).length;
      const whole = clipPolygonNear([{ x: 0, y: 0, z: 1 }, { x: 1, y: 0, z: 2 }, { x: 0, y: 1, z: 3 }], 0.1).length;

      // Вся модель: маленький куб у самой камеры (масштаб 0.3, tz = 0.6), его ближние углы заходят за near
      const params = { ...BASE, scale: 0.3, tz: 0.6, ax: 30, ay: 45, f: 150 };
      const { image, depth } = newBuffers();
      const stats = renderScene(params, image, depth);
      const finite = image.data.every((v) => Number.isFinite(v)) && depth.every((v) => v === Infinity || (Number.isFinite(v) && v >= params.near - 1e-9));
      const reference = mismatchWithReference(params);
      return {
        ok: shapeOk && fan.length === 2 && allInFront && none === 0 && whole === 3 &&
          finite && reference.mismatches === 0 && reference.painted > 0 && stats.sent > stats.modelTriangles - stats.clippedAway,
        text: `A (0,0,-1), B (2,0,3), C (0,2,3), near 0.1: получилось ${polygon.length} вершины, две новые (0.55, 0, 0.1) и (0, 0.55, 0.1), ${fan.length} треугольника; целиком за near: ${none} вершин; целиком впереди: ${whole}. Куб (масштаб 0.3, tz = 0.6, углы 30 и 45, f = 150): отсечено целиком ${stats.clippedAway}, передано ${stats.sent} (было ${stats.modelTriangles}), закрашено ${reference.painted} пикселей, отличий от трассировки лучей ${reference.mismatches}, равноудалённых ${reference.ties}`
      };
    }
  },
  {
    name: 'При вращении куб не прозрачен: внутри силуэта нет пустых пикселей',
    run() {
      // Силуэт куба это выпуклая оболочка восьми проекций вершин. Каркас закрасил бы только линии,
      // а закрашенная модель должна покрыть всю площадь оболочки.
      const hullArea = (points) => {
        const sorted = [...points].sort((p, q) => p.x - q.x || p.y - q.y);
        const turn = (o, p, q) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
        const half = (list) => {
          const out = [];
          for (const point of list) {
            while (out.length >= 2 && turn(out[out.length - 2], out[out.length - 1], point) <= 0) out.pop();
            out.push(point);
          }
          out.pop();
          return out;
        };
        const hull = [...half(sorted), ...half([...sorted].reverse())];
        let area = 0;
        let perimeter = 0;
        for (let i = 0; i < hull.length; i += 1) {
          const p = hull[i];
          const q = hull[(i + 1) % hull.length];
          area += p.x * q.y - q.x * p.y;
          perimeter += Math.hypot(q.x - p.x, q.y - p.y);
        }
        return { area: Math.abs(area) / 2, perimeter };
      };

      let checked = 0;
      let good = 0;
      let sample = '';
      for (const pose of POSES) {
        for (const projection of ['perspective', 'ortho']) {
          const params = { ...BASE, ...pose, projection, model: 'cube' };
          const { image, depth } = newBuffers();
          renderScene(params, image, depth);
          const frame = computeFrame(params);
          const hull = hullArea(frame.screen);
          const painted = countPainted(image);
          checked += 1;
          // Отличие закрашенной площади от площади силуэта не больше длины его границы (граничные пиксели)
          if (Math.abs(painted - hull.area) <= hull.perimeter) {
            good += 1;
            if (!sample) sample = `например, углы ${pose.ax}/${pose.ay}/${pose.az}, ${projection === 'ortho' ? 'ортография' : 'перспектива'}: площадь силуэта ${formatNumber(hull.area)}, закрашено ${painted} пикселей`;
          }
        }
      }
      return {
        ok: good === checked,
        text: `проверено ${checked} положений (6 поворотов, 2 проекции): закрашенная площадь совпала с площадью силуэта в ${good}; ${sample}`
      };
    }
  },
  {
    name: 'Сброс очищает Z-буфер и восстанавливает положение',
    run() {
      return withState({}, () => {
        const { image, depth } = newBuffers();
        const emptyAtStart = depth.every((v) => v === Infinity);

        renderScene({ ...BASE, ax: 30, ay: 40 }, image, depth);
        const finiteAfter = depth.reduce((n, v) => n + (v === Infinity ? 0 : 1), 0);

        // Следующий кадр с пустой сценой (модель за камерой) не должен наследовать прошлый
        renderScene({ ...BASE, tz: -5 }, image, depth);
        const emptyAgain = depth.every((v) => v === Infinity) && countPainted(image) === 0;

        Object.assign(state, { ax: 77, ay: -40, az: 123, tz: 9, projection: 'ortho', mode: 'wire', cull: true, reverse: true, model: 'pyramid', shading: 'flat', normals: 'hard', ambient: 0.5, lx: -1 });
        state.colors.pyramid[0] = '#000000';
        resetState();
        const restored = state.ax === 0 && state.ay === 0 && state.az === 0 && state.tz === 5 &&
          state.projection === 'perspective' && state.mode === 'solid' && state.cull === false &&
          state.reverse === false && state.model === 'cube' &&
          state.shading === DEFAULTS.shading && state.normals === DEFAULTS.normals && state.ambient === DEFAULTS.ambient && state.lx === DEFAULTS.lx &&
          state.colors.pyramid[0] === DEFAULT_COLORS.pyramid[0];
        const a = newBuffers();
        renderScene(state, a.image, a.depth);
        const b = newBuffers();
        renderScene({ ...DEFAULTS }, b.image, b.depth);
        const sameAsDefault = diffImages(a.image, b.image) === 0;
        return {
          ok: emptyAtStart && finiteAfter > 1000 && emptyAgain && restored && sameAsDefault,
          text: `Z-буфер после очистки весь Infinity; после кадра заполнено ${finiteAfter} ячеек; кадр с пустой сценой после него снова весь Infinity и без закрашенных пикселей; после сброса параметры и цвета исходные, кадр совпадает с кадром по умолчанию`
        };
      });
    }
  },
  {
    name: 'Отсечение обратных граней: изображение то же, треугольников меньше',
    run() {
      let configs = 0;
      let identical = 0;
      let realTotal = 0;
      let tieTotal = 0;
      let withoutTotal = 0;
      let withTotal = 0;
      for (const model of ['cube', 'pyramid']) {
        for (const projection of ['perspective', 'ortho']) {
          for (const pose of POSES) {
            for (const tz of [3, 6]) {
              const base = { ...BASE, ...pose, projection, model, tz };
              const off = newBuffers();
              const on = newBuffers();
              const statsOff = renderScene({ ...base, cull: false }, off.image, off.depth);
              const statsOn = renderScene({ ...base, cull: true }, on.image, on.depth);
              configs += 1;
              withoutTotal += statsOff.sent;
              withTotal += statsOn.sent;
              const d = diffDetailed(off.image, off.depth, on.image, on.depth);
              realTotal += d.real;
              tieTotal += d.ties;
              if (d.real === 0 && d.ties === 0) identical += 1;
            }
          }
        }
      }
      return {
        ok: realTotal === 0 && withTotal < withoutTotal,
        text: `проверено ${configs} конфигураций (2 модели, 2 проекции, 6 поворотов, 2 расстояния); изображения полностью совпали в ${identical}; пикселей с другой видимой поверхностью ${realTotal}, пикселей-равноудалённостей на общем ребре ${tieTotal}; треугольников передано растеризатору всего ${withoutTotal} без отсечения и ${withTotal} с отсечением`
      };
    }
  },
  {
    name: 'Сверка с независимой трассировкой лучей (дополнительно)',
    run() {
      let total = 0;
      let mismatches = 0;
      let ties = 0;
      let boundary = 0;
      let worst = 0;
      for (const model of ['cube', 'pyramid']) {
        for (const projection of ['perspective', 'ortho']) {
          for (const pose of POSES.slice(0, 4)) {
            const r = mismatchWithReference({ ...BASE, ...pose, projection, model });
            total += WIDTH * HEIGHT;
            mismatches += r.mismatches;
            ties += r.ties;
            boundary += r.boundary;
            worst = Math.max(worst, r.mismatches);
          }
        }
      }
      return {
        ok: mismatches === 0,
        text: `сравнено ${total} пикселей (2 модели, 2 проекции, 4 поворота); настоящих отличий ${mismatches}; не считаются отличием: равноудалённых граней на общем ребре ${ties}, центр пикселя на границе треугольника в пределах 1e-6 ${boundary}`
      };
    }
  },
  {
    name: 'Модель: прямой и обратный порядок треугольников дают один кадр (дополнительно)',
    run() {
      let configs = 0;
      let identical = 0;
      let realTotal = 0;
      let tieTotal = 0;
      for (const model of ['cube', 'pyramid']) {
        for (const projection of ['perspective', 'ortho']) {
          for (const pose of POSES) {
            const base = { ...BASE, ...pose, projection, model };
            const one = newBuffers();
            const two = newBuffers();
            renderScene({ ...base, reverse: false }, one.image, one.depth);
            renderScene({ ...base, reverse: true }, two.image, two.depth);
            const d = diffDetailed(one.image, one.depth, two.image, two.depth);
            configs += 1;
            realTotal += d.real;
            tieTotal += d.ties;
            if (d.real === 0 && d.ties === 0) identical += 1;
          }
        }
      }
      return {
        ok: realTotal === 0,
        text: `проверено ${configs} конфигураций; кадры полностью совпали в ${identical}; пикселей с другой видимой поверхностью ${realTotal}; пикселей-равноудалённостей на общем ребре (центр пикселя точно на ребре, побеждает первый нарисованный) ${tieTotal}`
      };
    }
  }
];

// 9b. Проверки занятия 10: освещение

const SQRT3 = Math.sqrt(3);
const SQRT5 = Math.sqrt(5);

// Нормали граней, найденные вручную из геометрии (порядок как в MODELS.*.faces), в системе модели.
// Куб: оси. Пирамида: боковая грань наклонена так, что нормаль (0, 1, -2) / sqrt(5) для z = -1 и т. д.
const HAND_FACE_NORMALS = {
  cube: [[0, 0, -1], [0, 0, 1], [0, -1, 0], [0, 1, 0], [-1, 0, 0], [1, 0, 0]],
  pyramid: [[0, 1, -2], [2, 1, 0], [0, 1, 2], [-2, 1, 0], [0, -1, 0]].map((v, i) => (i < 4 ? v.map((c) => c / SQRT5) : v))
};

// Удвоенная площадь одного треугольника каждой грани (длина векторного произведения): куб, треугольник
// это половина квадрата 2 x 2, площадь 2, удвоенная 4; пирамида: боковой треугольник с основанием 2 и высотой
// sqrt(5) имеет площадь sqrt(5), удвоенную 2 * sqrt(5); половина основания 2 x 2 даёт 4.
const HAND_DOUBLE_AREA = {
  cube: [4, 4, 4, 4, 4, 4],
  pyramid: [2 * SQRT5, 2 * SQRT5, 2 * SQRT5, 2 * SQRT5, 4]
};

// Нормаль вершины, найденная вручную: сумма по граням вершины, где слагаемое это (число треугольников грани,
// содержащих вершину) * (удвоенная площадь треугольника) * (нормаль грани). Четырёхугольник [a, b, c, d] делится на
// треугольники [a, b, c] и [a, c, d], значит a и c входят в оба треугольника, b и d только в один;
// у треугольной грани вершина входит в единственный треугольник.
function handVertexNormal(model, vertexIndex) {
  const sum = [0, 0, 0];
  MODELS[model].faces.forEach((face, f) => {
    const m = face.indices.length;
    const position = face.indices.indexOf(vertexIndex);
    if (position < 0) return;
    let count = 0;
    for (let i = 1; i + 1 < m; i += 1) {
      if (position === 0 || position === i || position === i + 1) count += 1;
    }
    for (let k = 0; k < 3; k += 1) {
      sum[k] += count * HAND_DOUBLE_AREA[model][f] * HAND_FACE_NORMALS[model][f][k];
    }
  });
  const length = Math.hypot(...sum);
  return sum.map((c) => c / length);
}

const HAND_VERTEX_NORMALS = {
  cube: MODELS.cube.vertices.map((v, i) => handVertexNormal('cube', i)),
  pyramid: MODELS.pyramid.vertices.map((v, i) => handVertexNormal('pyramid', i))
};

// Поворот направления линейной частью матрицы модели (перенос не применяется), результат нормализуется
function rotateDirection(p, v) {
  const m = buildModelMatrix(p);
  const r = [0, 1, 2].map((i) => m[i][0] * v[0] + m[i][1] * v[1] + m[i][2] * v[2]);
  return normalize({ x: r[0], y: r[1], z: r[2] });
}

// Независимая формула интенсивности: своя нормировка света, без функций lambert и diffuse
function refIntensity(n, p) {
  const len = Math.hypot(p.lx, p.ly, p.lz);
  const d = len < 1e-12 ? 0 : Math.max(0, (n.x * p.lx + n.y * p.ly + n.z * p.lz) / len);
  return Math.min(1, Math.max(0, p.ambient + p.strength * d));
}

function refShade(base, intensity) {
  return base.map((v) => Math.round(v * intensity));
}

function paletteOf(p) {
  return (p.colors || DEFAULT_COLORS)[p.model].map(hexToRgb);
}

// Ожидаемый цвет Flat для попадания луча в грань
function flatExpected(p) {
  const palette = paletteOf(p);
  return (hit) => refShade(palette[hit.face], refIntensity(rotateDirection(p, HAND_FACE_NORMALS[p.model][hit.face]), p));
}

// Ожидаемый цвет Gouraud: интенсивности трёх вершин смешиваются по ТРЁХМЕРНЫМ барицентрическим весам точки
// попадания (1 - u - v, u, v) из трассировки лучей, то есть без экранной интерполяции и без поправки 1/z
function gouraudExpected(p) {
  const palette = paletteOf(p);
  const smooth = p.normals === 'smooth';
  return (hit) => {
    const ids = hit.triangle.indices;
    const weights = [1 - hit.u - hit.v, hit.u, hit.v];
    const faceI = refIntensity(rotateDirection(p, HAND_FACE_NORMALS[p.model][hit.face]), p);
    let intensity = 0;
    ids.forEach((id, k) => {
      const vertexI = smooth ? refIntensity(rotateDirection(p, HAND_VERTEX_NORMALS[p.model][id]), p) : faceI;
      intensity += weights[k] * vertexI;
    });
    return refShade(palette[hit.face], intensity);
  };
}

function renderFrame(p) {
  const { image, depth } = newBuffers();
  const stats = renderScene(p, image, depth);
  return { image, depth, stats };
}

function maxChannelDiff(a, b) {
  let max = 0;
  let count = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const d = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
    if (d > 0) count += 1;
    max = Math.max(max, d);
  }
  return { max, count };
}

function distinctColors(image) {
  const seen = new Set();
  for (let i = 0; i < image.data.length; i += 4) {
    if (image.data[i] === BACKGROUND[0] && image.data[i + 1] === BACKGROUND[1] && image.data[i + 2] === BACKGROUND[2]) continue;
    seen.add(image.data[i] + ',' + image.data[i + 1] + ',' + image.data[i + 2]);
  }
  return seen.size;
}

// Положения для проверок, где фигура целиком в кадре
const LIGHT_POSES = [
  { ax: 0, ay: 0, az: 0 },
  { ax: 30, ay: 40, az: 0 },
  { ax: 20, ay: 200, az: 15 },
  { ax: -50, ay: 75, az: 33 }
];

const SHADING_CONFIGS = [
  { shading: 'flat', normals: 'hard', label: 'Flat' },
  { shading: 'gouraud', normals: 'hard', label: 'Gouraud, жёсткие' },
  { shading: 'gouraud', normals: 'smooth', label: 'Gouraud, сглаженные' }
];

const LIGHT_TRIALS = [
  {
    name: 'ambient = 1, strength = 0: все грани получают базовый цвет',
    run() {
      let configs = 0;
      let same = 0;
      for (const model of ['cube', 'pyramid']) {
        for (const projection of ['perspective', 'ortho']) {
          for (const pose of LIGHT_POSES) {
            const unlit = renderFrame({ ...DEFAULTS, ...pose, model, projection, shading: 'none' });
            for (const cfg of SHADING_CONFIGS) {
              const lit = renderFrame({ ...DEFAULTS, ...pose, model, projection, shading: cfg.shading, normals: cfg.normals, ambient: 1, strength: 0 });
              configs += 1;
              if (diffImages(unlit.image, lit.image) === 0 && lit.stats.passed === unlit.stats.passed) same += 1;
            }
          }
        }
      }
      return { ok: same === configs, text: `проверено ${configs} кадров (2 модели, 2 проекции, 4 положения, Flat и два вида Gouraud); совпало пиксель в пиксель с кадром без освещения: ${same}` };
    }
  },
  {
    name: 'N и L совпадают: диффузная часть равна 1',
    run() {
      const vectors = [{ x: 0, y: 0, z: -1 }, { x: 3, y: -4, z: 12 }, { x: 0.2, y: 0.5, z: -0.1 }];
      const values = vectors.map((v) => diffuse(v, { x: v.x * 7, y: v.y * 7, z: v.z * 7 }));
      const vectorsOk = values.every((d) => Math.abs(d - 1) < 1e-12);
      // В сцене: свет направлен вдоль нормали передней грани куба (0, 0, -1), центр кадра принадлежит этой грани
      const p = { ...DEFAULTS, shading: 'flat', lx: 0, ly: 0, lz: -3 };
      const frame = computeFrame(p);
      const n = faceNormal(frame.camera[0], frame.camera[3], frame.camera[2]);
      const { image } = renderFrame(p);
      const base = hexToRgb(DEFAULT_COLORS.cube[0]);
      const center = pixelRgb(image, WIDTH / 2, HEIGHT / 2);
      return {
        ok: vectorsOk && sameRgb(center, base) && Math.abs(dot(n, lightDirection(p)) - 1) < 1e-12,
        text: `diffuse для N = L (и для L, умноженного на 7): ${values.map(formatNumber).join(', ')}; в сцене N = (${formatNumber(n.x)}, ${formatNumber(n.y)}, ${formatNumber(n.z)}), N . L = 1, интенсивность 0.15 + 0.85 * 1 = 1, пиксель центра (${center.join(', ')}) равен базовому (${base.join(', ')})`
      };
    }
  },
  {
    name: 'N и L перпендикулярны: диффузная часть равна 0',
    run() {
      const d = diffuse({ x: 0, y: 0, z: -1 }, { x: 1, y: 0, z: 0 });
      const p = { ...DEFAULTS, shading: 'flat', lx: 1, ly: 0, lz: 0 };
      const { image } = renderFrame(p);
      const base = hexToRgb(DEFAULT_COLORS.cube[0]);
      const expected = shadeColor(base, 0.15);
      const center = pixelRgb(image, WIDTH / 2, HEIGHT / 2);
      return {
        ok: d === 0 && sameRgb(center, expected),
        text: `N = (0, 0, -1), L = (1, 0, 0): diffuse ${formatNumber(d)}, интенсивность равна ambient 0.15; пиксель центра (${center.join(', ')}), ожидалось ${base.join(', ')} * 0.15 = (${expected.join(', ')})`
      };
    }
  },
  {
    name: 'N противоположна L: диффузная часть равна 0, а не отрицательна',
    run() {
      const n = { x: 0, y: 0, z: -1 };
      const l = { x: 0, y: 0, z: 1 };
      const raw = dot(n, l);
      const d = diffuse(n, l);
      const p = { ...DEFAULTS, shading: 'flat', lx: 0, ly: 0, lz: 1 };
      const { image } = renderFrame(p);
      const expected = shadeColor(hexToRgb(DEFAULT_COLORS.cube[0]), 0.15);
      const center = pixelRgb(image, WIDTH / 2, HEIGHT / 2);
      return {
        ok: raw === -1 && d === 0 && sameRgb(center, expected) && lambert(n, l, 0.15, 0.85) === 0.15,
        text: `N . L = ${formatNumber(raw)}, diffuse = ${formatNumber(d)}, интенсивность 0.15; пиксель центра (${center.join(', ')}) равен (${expected.join(', ')})`
      };
    }
  },
  {
    name: 'Поворот куба меняет яркость при неподвижном свете',
    run() {
      const poseA = { ...DEFAULTS, shading: 'flat', ax: 0, ay: 0, az: 0 };
      const poseB = { ...DEFAULTS, shading: 'flat', ax: 0, ay: 40, az: 0 };
      const poseC = { ...DEFAULTS, shading: 'flat', ax: 0, ay: 360, az: 0 };
      const intensities = (p) => {
        const camera = computeFrame(p).camera;
        const l = lightDirection(p);
        return MODELS.cube.faces.map((face) => lambert(faceNormal(camera[face.indices[0]], camera[face.indices[1]], camera[face.indices[2]]), l, p.ambient, p.strength));
      };
      const ia = intensities(poseA);
      const ib = intensities(poseB);
      const ic = intensities(poseC);
      const changed = ia.some((v, i) => Math.abs(v - ib[i]) > 1e-3);
      const back = ia.every((v, i) => Math.abs(v - ic[i]) < 1e-9);
      const lightSame = JSON.stringify(lightDirection(poseA)) === JSON.stringify(lightDirection(poseB));
      const fa = renderFrame(poseA);
      const fb = renderFrame(poseB);
      return {
        ok: changed && back && lightSame && diffImages(fa.image, fb.image) > 0,
        text: `интенсивности шести граней при Y = 0: ${ia.map(formatNumber).join(', ')}; при Y = 40: ${ib.map(formatNumber).join(', ')}; при Y = 360 снова как при 0; вектор света в обоих положениях один и тот же; кадры различаются в ${diffImages(fa.image, fb.image)} пикселях`
      };
    }
  },
  {
    name: 'Flat и Gouraud различаются на модели со сглаженными нормалями',
    run() {
      const pose = { ...DEFAULTS, ax: 30, ay: 40, az: 0 };
      const flat = renderFrame({ ...pose, shading: 'flat' });
      const smooth = renderFrame({ ...pose, shading: 'gouraud', normals: 'smooth' });
      const diff = diffImages(flat.image, smooth.image);
      const flatColors = distinctColors(flat.image);
      const smoothColors = distinctColors(smooth.image);
      return {
        ok: diff > 1000 && flatColors === 3 && smoothColors > 50,
        text: `куб (углы 30 и 40): Flat даёт ${flatColors} разных цвета (по числу видимых граней), Gouraud со сглаженными нормалями ${smoothColors}; кадры различаются в ${diff} пикселях`
      };
    }
  },
  {
    name: 'Жёсткие нормали сохраняют грани куба плоскими',
    run() {
      let configs = 0;
      let flatLook = 0;
      let worst = 0;
      for (const projection of ['perspective', 'ortho']) {
        for (const pose of LIGHT_POSES) {
          const flat = renderFrame({ ...DEFAULTS, ...pose, projection, shading: 'flat' });
          const hard = renderFrame({ ...DEFAULTS, ...pose, projection, shading: 'gouraud', normals: 'hard' });
          const d = maxChannelDiff(flat.image, hard.image);
          worst = Math.max(worst, d.max);
          configs += 1;
          // Разница не больше одного уровня канала (округление), число цветов то же, что у Flat
          if (d.max <= 1 && distinctColors(hard.image) <= 6) flatLook += 1;
        }
      }
      return {
        ok: flatLook === configs,
        text: `проверено ${configs} кадров куба (2 проекции, 4 положения): Gouraud с жёсткими нормалями наибольшая разница каналов с Flat ${worst} (0 это полное совпадение), цветов в кадре не больше шести (по числу граней), то есть каждая грань плоская`
      };
    }
  },
  {
    name: 'В перспективе интенсивность интерполируется с поправкой 1/z',
    run() {
      const f = 250;
      const P = [{ x: -1, y: -1, z: 3 }, { x: 2.5, y: -1, z: 7 }, { x: 0, y: 2, z: 4 }];
      const I = [0.1, 0.9, 0.5];
      const screen = P.map((v, k) => ({ x: WIDTH / 2 + f * v.x / v.z, y: HEIGHT / 2 - f * v.y / v.z, z: v.z, intensity: I[k] }));
      const { image, depth } = newBuffers();
      const white = [255, 255, 255];
      const r = rasterTriangle(screen[0], screen[1], screen[2], white, image, depth, true, true);

      const n = normal(P[0], P[1], P[2]);
      const nn = dot(n, n);
      let checked = 0;
      let maxColorError = 0;
      let maxFormulaError = 0;
      let maxScreenLinearError = 0;
      for (let y = 0; y < HEIGHT; y += 1) {
        for (let x = 0; x < WIDTH; x += 1) {
          if (depth[y * WIDTH + x] === Infinity) continue;
          // Точное значение: луч через центр пикселя пересекает плоскость треугольника в точке Q,
          // интенсивность линейна в пространстве, то есть равна сумме интенсивностей с трёхмерными весами Q
          const dir = { x: (x + 0.5 - WIDTH / 2) / f, y: -(y + 0.5 - HEIGHT / 2) / f, z: 1 };
          const t = dot(n, P[0]) / dot(n, dir);
          const q = { x: dir.x * t, y: dir.y * t, z: dir.z * t };
          const la = dot(cross(sub(P[1], q), sub(P[2], q)), n) / nn;
          const lb = dot(cross(sub(P[2], q), sub(P[0], q)), n) / nn;
          const lc = dot(cross(sub(P[0], q), sub(P[1], q)), n) / nn;
          const exact = la * I[0] + lb * I[1] + lc * I[2];

          const w = barycentric(screen[0], screen[1], screen[2], { x: x + 0.5, y: y + 0.5 });
          maxFormulaError = Math.max(maxFormulaError, Math.abs(intensityAt(w, screen[0], screen[1], screen[2], true) - exact));
          maxScreenLinearError = Math.max(maxScreenLinearError, Math.abs(intensityAt(w, screen[0], screen[1], screen[2], false) - exact));
          maxColorError = Math.max(maxColorError, Math.abs(pixelRgb(image, x, y)[0] - Math.round(255 * exact)));
          checked += 1;
        }
      }
      return {
        ok: checked > 1000 && r.bad === 0 && maxFormulaError < 1e-9 && maxColorError <= 1 && maxScreenLinearError > 0.02,
        text: `проверено ${checked} пикселей треугольника с глубинами 3, 7, 4 и интенсивностями 0.1, 0.9, 0.5; наибольшее отличие формулы с 1/z от точного значения ${maxFormulaError.toExponential(2)}; цвет в кадре отличается от точного не более чем на ${maxColorError} в значении канала; у интерполяции без поправки отличие до ${formatNumber(maxScreenLinearError)}`
      };
    }
  },
  {
    name: 'Z-буфер корректен в обоих режимах',
    run() {
      let configs = 0;
      let identical = 0;
      for (const model of ['cube', 'pyramid']) {
        for (const projection of ['perspective', 'ortho']) {
          for (const pose of POSES) {
            const base = { ...DEFAULTS, ...pose, model, projection };
            const unlit = renderFrame({ ...base, shading: 'none' });
            for (const cfg of SHADING_CONFIGS) {
              const lit = renderFrame({ ...base, shading: cfg.shading, normals: cfg.normals });
              configs += 1;
              // Освещение не должно влиять на то, какая поверхность видна: буферы глубины совпадают ячейка в ячейку
              let sameDepth = true;
              for (let i = 0; i < unlit.depth.length; i += 1) {
                if (unlit.depth[i] !== lit.depth[i]) { sameDepth = false; break; }
              }
              if (sameDepth && countPainted(lit.image) === countPainted(unlit.image) && lit.stats.bad === 0) identical += 1;
            }
          }
        }
      }
      return {
        ok: identical === configs,
        text: `проверено ${configs} кадров (2 модели, 2 проекции, 6 положений, Flat и два вида Gouraud): буфер глубины совпал с кадром без освещения во всех ${identical}, число закрашенных пикселей то же; видимую грань в каждом пикселе сверяют проверки 13 и 14 с трассировкой лучей`
      };
    }
  },
  {
    name: 'Отсечение near не даёт NaN и разрывов',
    run() {
      // Ручной пример: A (0,0,-1) I = 0.2, B (2,0,3) I = 0.8, C (0,2,3) I = 0.5, near = 0.1
      const A = { x: 0, y: 0, z: -1, intensity: 0.2 };
      const B = { x: 2, y: 0, z: 3, intensity: 0.8 };
      const C = { x: 0, y: 2, z: 3, intensity: 0.5 };
      const polygon = clipPolygonNear([A, B, C], 0.1);
      // На ребре AB: t = 1.1 / 4 = 0.275, I = 0.2 + 0.275 * 0.6 = 0.365; на ребре CA: t = 2.9 / 4 = 0.725, I = 0.5 + 0.725 * (-0.3) = 0.2825
      const handOk = polygon.length === 4 && near(polygon[0].intensity, 0.365) && near(polygon[3].intensity, 0.2825) &&
        near(polygon[0].x, 0.55) && near(polygon[3].y, 0.55) && polygon[1].intensity === 0.8 && polygon[2].intensity === 0.5;

      let frames = 0;
      let badFrames = 0;
      let badPixels = 0;
      const distances = [5, 2, 1.5, 1.1, 1.0, 0.5, 0.2, 0.1, 0.05, 0];
      const poses = [[0, 0, 0], [30, 40, 10], [45, 45, 45], [90, 0, 0]];
      for (const model of ['cube', 'pyramid']) {
        for (const projection of ['perspective', 'ortho']) {
          for (const cfg of SHADING_CONFIGS) {
            for (const tz of distances) {
              for (const [ax, ay, az] of poses) {
                const { depth, stats } = renderFrame({ ...DEFAULTS, model, projection, tz, ax, ay, az, shading: cfg.shading, normals: cfg.normals });
                frames += 1;
                badPixels += stats.bad;
                if (stats.bad > 0 || !depth.every((v) => v === Infinity || Number.isFinite(v))) badFrames += 1;
              }
            }
          }
        }
      }
      // Куб у самой камеры: ближние углы за near, кадр сверяется с трассировкой лучей (проверка на разрывы)
      const clipped = { ...DEFAULTS, scale: 0.3, tz: 0.6, ax: 30, ay: 45, f: 150 };
      const results = ['hard', 'smooth'].map((normals) => mismatchWithReference({ ...clipped, shading: 'gouraud', normals }, gouraudExpected({ ...clipped, shading: 'gouraud', normals }), 1, true));
      const sent = renderFrame({ ...clipped, shading: 'gouraud' }).stats;
      return {
        ok: handOk && badFrames === 0 && results.every((r) => r.mismatches === 0 && r.painted > 0) && sent.sent > sent.modelTriangles - sent.clippedAway,
        text: `ручной пример: новые вершины имеют интенсивности ${+polygon[0].intensity.toFixed(4)} и ${+polygon[3].intensity.toFixed(4)} (ожидалось 0.365 и 0.2825); ${frames} кадров с tz от 5 до 0: невычисляемых пикселей ${badPixels}, кадров с нечисловой глубиной ${badFrames}; куб у камеры (масштаб 0.3, tz = 0.6): закрашено ${results[0].painted} пикселей, отличий от трассировки лучей ${results[0].mismatches} (жёсткие) и ${results[1].mismatches} (сглаженные)`
      };
    }
  },
  {
    name: 'Нормали граней совпадают с найденными вручную и смотрят наружу (дополнительно)',
    run() {
      let checked = 0;
      let good = 0;
      for (const model of ['cube', 'pyramid']) {
        for (const pose of POSES) {
          const p = { ...DEFAULTS, ...pose, model };
          const camera = computeFrame(p).camera;
          for (const triangle of MODELS[model].triangles) {
            const [a, b, c] = triangle.indices.map((i) => camera[i]);
            const n = faceNormal(a, b, c);
            const hand = rotateDirection(p, HAND_FACE_NORMALS[model][triangle.face]);
            checked += 1;
            if (n && Math.abs(dot(n, hand) - 1) < 1e-12) good += 1;
          }
        }
      }
      const swapped = faceNormal({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 1, y: 0, z: 0 });
      const straight = faceNormal({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
      const flipped = swapped.z === -straight.z && straight.z === 1;
      const degenerate = faceNormal({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 1 }, { x: 2, y: 2, z: 2 }) === null;
      const example = shadeColor([200, 120, 80], 0.5);
      const ambientOnly = example.join() === '100,60,40' && lambert(null, { x: 0, y: 0, z: 1 }, 0.15, 0.85) === 0.15 && lambert({ x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: 0 }, 0.15, 0.85) === 0.15;
      return {
        ok: good === checked && flipped && degenerate && ambientOnly,
        text: `${checked} треугольников (2 модели, 6 положений): нормаль из векторного произведения совпала с найденной вручную в ${good}; перестановка B и C меняет знак нормали (z = ${straight.z} и ${swapped.z}); вырожденный треугольник даёт null; при нулевой нормали или нулевом свете остаётся ambient; пример из задания: цвет (200, 120, 80) при интенсивности 0.5 даёт (${example.join(', ')})`
      };
    }
  },
  {
    name: 'Сглаженные нормали вершин (усреднение по треугольникам) совпадают с найденными вручную (дополнительно)',
    run() {
      let checked = 0;
      let good = 0;
      for (const model of ['cube', 'pyramid']) {
        for (const pose of POSES) {
          const p = { ...DEFAULTS, ...pose, model };
          const camera = computeFrame(p).camera;
          const normals = averagedNormals(camera, MODELS[model].triangles);
          normals.forEach((n, i) => {
            const hand = rotateDirection(p, HAND_VERTEX_NORMALS[model][i]);
            checked += 1;
            if (n && Math.abs(dot(n, hand) - 1) < 1e-12) good += 1;
          });
        }
      }
      // Каждая нормаль единичная; отклонение угловой нормали куба от направления в угол (+-1, +-1, +-1)
      // показывает влияние диагонали, на которую разбита грань
      let unit = true;
      let worstAngle = 0;
      MODELS.cube.vertices.forEach((v, i) => {
        const n = averagedNormals(MODELS.cube.vertices, MODELS.cube.triangles)[i];
        unit = unit && Math.abs(Math.hypot(n.x, n.y, n.z) - 1) < 1e-12;
        const cos = (n.x * v.x + n.y * v.y + n.z * v.z) / SQRT3;
        worstAngle = Math.max(worstAngle, Math.acos(Math.min(1, cos)) * 180 / Math.PI);
      });
      const sample = HAND_VERTEX_NORMALS.cube[0].map(formatNumber).join(', ');
      return {
        ok: good === checked && unit,
        text: `${checked} нормалей вершин (2 модели, 6 положений) совпали с найденными вручную в ${good}; пример, вершина куба V0: (${sample}); из-за диагонали, на которую разбита каждая грань, угловые нормали куба отклоняются от направления в угол (+-1, +-1, +-1) до ${formatNumber(worstAngle)} градуса`
      };
    }
  },
  {
    name: 'Flat сверен с независимой трассировкой лучей (дополнительно)',
    run() {
      let total = 0;
      let mismatches = 0;
      let ties = 0;
      let boundary = 0;
      let worst = 0;
      let frames = 0;
      for (const model of ['cube', 'pyramid']) {
        for (const projection of ['perspective', 'ortho']) {
          for (const pose of LIGHT_POSES.slice(1)) {
            const p = { ...DEFAULTS, ...pose, model, projection, shading: 'flat' };
            const r = mismatchWithReference(p, flatExpected(p), 0, true);
            frames += 1;
            total += r.painted;
            mismatches += r.mismatches;
            ties += r.ties;
            boundary += r.boundary;
            worst = Math.max(worst, r.maxDiff);
          }
        }
      }
      return {
        ok: mismatches === 0 && total > 10000,
        text: `${frames} кадров (2 модели, 2 проекции, 3 положения), закрашено ${total} пикселей; ожидаемый цвет считается по нормалям, найденным вручную, и независимой формуле; настоящих отличий ${mismatches}; не считаются: равноудалённых граней ${ties}, центр пикселя на границе ${boundary}`
      };
    }
  },
  {
    name: 'Gouraud сверен с независимой трассировкой лучей с трёхмерными весами (дополнительно)',
    run() {
      let total = 0;
      let mismatches = 0;
      let ties = 0;
      let boundary = 0;
      let worst = 0;
      let frames = 0;
      for (const normals of ['hard', 'smooth']) {
        for (const model of ['cube', 'pyramid']) {
          for (const projection of ['perspective', 'ortho']) {
            for (const pose of LIGHT_POSES.slice(1)) {
              const p = { ...DEFAULTS, ...pose, model, projection, shading: 'gouraud', normals };
              const r = mismatchWithReference(p, gouraudExpected(p), 1, true);
              frames += 1;
              total += r.painted;
              mismatches += r.mismatches;
              ties += r.ties;
              boundary += r.boundary;
              worst = Math.max(worst, r.maxDiff);
            }
          }
        }
      }
      return {
        ok: mismatches === 0 && total > 20000,
        text: `${frames} кадров (жёсткие и сглаженные нормали, 2 модели, 2 проекции, 3 положения), закрашено ${total} пикселей; ожидаемая интенсивность это сумма интенсивностей вершин с трёхмерными весами точки попадания луча; настоящих отличий ${mismatches} (допуск один уровень канала из-за округления, наибольшее найденное отличие ${worst}); не считаются: равноудалённых граней ${ties}, центр пикселя на границе ${boundary}`
      };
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
  const solid = runList(SOLID_TRIALS, '#solidBody');
  const light = runList(LIGHT_TRIALS, '#lightBody');
  document.querySelector('#testSummary').textContent =
    `Занятие 10: ${light} из ${LIGHT_TRIALS.length}. Занятие 9: ${solid} из ${SOLID_TRIALS.length}. Занятие 8, испытания: ${trials} из ${TRIALS.length}. Занятие 8, математика: ${maths} из ${MATH_CHECKS.length}.`;
  needsRedraw = true;
}

document.querySelector('#runTests').addEventListener('click', runTests);


// 10. Запуск

fillVertexOptions();
fillFaceOptions();
syncControls();
requestAnimationFrame(frameLoop);
