// ============================================================================
// Caza del Éter: Umbral de Ceniza — proceduralModels.js
// Escultura 100% por código: ensamblajes jerárquicos articulados, geometría
// esculpida con primitivas combinadas y texturas procedurales en Canvas
// (albedo, bump simulado y emisivos). Sin un solo asset externo.
// ============================================================================

import * as THREE from 'three';

// ---------------------------------------------------------------------------
// RNG determinista (mulberry32) para resultados reproducibles.
// ---------------------------------------------------------------------------
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

export function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function fbm(x, y, oct = 4) {
  let amp = 0.5, f = 1, sum = 0;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise(x * f, y * f);
    amp *= 0.5; f *= 2.03;
  }
  return sum;
}

// ---------------------------------------------------------------------------
// Utilidades de geometría: transformar, pintar (color por vértice) y fusionar.
// ---------------------------------------------------------------------------
export function xform(geom, p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1]) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(p[0], p[1], p[2]),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(r[0], r[1], r[2])),
    new THREE.Vector3(s[0], s[1], s[2])
  );
  geom.applyMatrix4(m);
  return geom;
}

export function paintGeom(geom, hex, jitter = 0) {
  const c = new THREE.Color(hex);
  const n = geom.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const j = 1 + (Math.random() - 0.5) * jitter;
    arr[i * 3] = c.r * j; arr[i * 3 + 1] = c.g * j; arr[i * 3 + 2] = c.b * j;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geom;
}

// Pinta un degradado vertical entre dos colores (para hierba, copas...).
export function paintGradientY(geom, hexBottom, hexTop, yMin, yMax) {
  const cb = new THREE.Color(hexBottom), ct = new THREE.Color(hexTop);
  const pos = geom.attributes.position;
  const arr = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = THREE.MathUtils.clamp((pos.getY(i) - yMin) / Math.max(0.0001, yMax - yMin), 0, 1);
    c.lerpColors(cb, ct, t);
    arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geom;
}

export function mergeGeoms(geoms) {
  const out = new THREE.BufferGeometry();
  const pos = [], nor = [], uv = [], col = [];
  for (const g0 of geoms) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    const p = g.attributes.position, n = g.attributes.normal;
    const u = g.attributes.uv, c = g.attributes.color;
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      if (u) uv.push(u.getX(i), u.getY(i)); else uv.push(0, 0);
      if (c) col.push(c.getX(i), c.getY(i), c.getZ(i)); else col.push(1, 1, 1);
    }
  }
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}

// Tubo orgánico a lo largo de una curva (cuernos, ramas).
export function tubeFrom(points, radius, tubularSeg = 12, radialSeg = 6) {
  const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(p[0], p[1], p[2])));
  return new THREE.TubeGeometry(curve, tubularSeg, radius, radialSeg, false);
}

// ---------------------------------------------------------------------------
// Fábrica de texturas en Canvas.
// ---------------------------------------------------------------------------
function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  return c;
}

export function canvasTexture(size, draw, { repeat = 1, srgb = true } = {}) {
  const c = makeCanvas(size);
  draw(c.getContext('2d'), size);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.anisotropy = 4;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Suelo del valle: roca volcánica, ceniza y parches de musgo con chispas.
export function groundTexture() {
  return canvasTexture(256, (ctx, S) => {
    const img = ctx.createImageData(S, S);
    const d = img.data;
    const rock = [112, 96, 82], ash = [150, 140, 128], moss = [74, 96, 62];
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const n1 = fbm(x * 0.05, y * 0.05, 4);
        const n2 = fbm(x * 0.13 + 40, y * 0.13 + 40, 3);
        const mossMask = THREE.MathUtils.smoothstep(fbm(x * 0.03 + 90, y * 0.03 + 90, 3), 0.55, 0.75);
        let r = rock[0] * n1 + ash[0] * (1 - n1);
        let g = rock[1] * n1 + ash[1] * (1 - n1);
        let b = rock[2] * n1 + ash[2] * (1 - n1);
        r = r * (1 - mossMask) + moss[0] * mossMask;
        g = g * (1 - mossMask) + moss[1] * mossMask;
        b = b * (1 - mossMask) + moss[2] * mossMask;
        const grain = (n2 - 0.5) * 34;
        const i = (y * S + x) * 4;
        d[i] = THREE.MathUtils.clamp(r + grain, 0, 255);
        d[i + 1] = THREE.MathUtils.clamp(g + grain, 0, 255);
        d[i + 2] = THREE.MathUtils.clamp(b + grain, 0, 255);
        d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    // Grietas oscuras con recorridos aleatorios.
    ctx.strokeStyle = 'rgba(38,30,26,0.55)';
    for (let k = 0; k < 26; k++) {
      ctx.lineWidth = 0.6 + Math.random() * 1.2;
      let cx = Math.random() * S, cy = Math.random() * S;
      ctx.beginPath(); ctx.moveTo(cx, cy);
      for (let s = 0; s < 14; s++) {
        cx += (Math.random() - 0.5) * 22; cy += (Math.random() - 0.5) * 22;
        ctx.lineTo(cx, cy);
      }
      ctx.stroke();
    }
    // Brasas dispersas.
    for (let k = 0; k < 90; k++) {
      const a = 0.25 + Math.random() * 0.5;
      ctx.fillStyle = `rgba(255,${120 + (Math.random() * 60) | 0},60,${a})`;
      const r = 0.5 + Math.random() * 1.4;
      ctx.beginPath();
      ctx.arc(Math.random() * S, Math.random() * S, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }, { repeat: 26 });
}

// Corteza estriada.
export function barkTexture() {
  return canvasTexture(128, (ctx, S) => {
    const img = ctx.createImageData(S, S);
    const d = img.data;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const streak = fbm(x * 0.55, y * 0.06, 3);
        const n = fbm(x * 0.2, y * 0.2, 2);
        let v = 44 + streak * 70 + (n - 0.5) * 26;
        const i = (y * S + x) * 4;
        d[i] = v * 1.06; d[i + 1] = v * 0.92; d[i + 2] = v * 0.78; d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    ctx.strokeStyle = 'rgba(20,14,10,0.5)';
    for (let k = 0; k < 18; k++) {
      ctx.lineWidth = 0.6 + Math.random();
      const x0 = Math.random() * S;
      ctx.beginPath(); ctx.moveTo(x0, 0);
      ctx.lineTo(x0 + (Math.random() - 0.5) * 14, S);
      ctx.stroke();
    }
  }, { repeat: 2 });
}

// Placa de armadura: bronce cepillado con remaches.
export function plateTexture() {
  return canvasTexture(128, (ctx, S) => {
    const img = ctx.createImageData(S, S);
    const d = img.data;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const brush = fbm(x * 0.9, y * 0.05, 2);
        const n = fbm(x * 0.1 + 5, y * 0.1 + 5, 2);
        let v = 120 + brush * 54 + (n - 0.5) * 30;
        const i = (y * S + x) * 4;
        d[i] = v * 1.02; d[i + 1] = v * 0.9; d[i + 2] = v * 0.72; d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    // Arañazos.
    ctx.strokeStyle = 'rgba(60,45,30,0.35)';
    for (let k = 0; k < 10; k++) {
      ctx.beginPath();
      const x0 = Math.random() * S, y0 = Math.random() * S;
      ctx.moveTo(x0, y0);
      ctx.lineTo(x0 + 10 + Math.random() * 30, y0 + (Math.random() - 0.5) * 6);
      ctx.stroke();
    }
    // Remaches en el borde.
    ctx.fillStyle = 'rgba(40,32,24,0.8)';
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(S / 2 + Math.cos(a) * S * 0.42, S / 2 + Math.sin(a) * S * 0.42, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

// Tela tejida para capa y faldones.
export function clothTexture() {
  return canvasTexture(64, (ctx, S) => {
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const weave = ((x >> 2) + (y >> 2)) % 2 === 0 ? 1 : 0.82;
        const n = 0.9 + fbm(x * 0.3, y * 0.3, 2) * 0.2;
        const v = 60 * weave * n;
        ctx.fillStyle = `rgb(${v * 1.25},${v * 1.05},${v * 0.9})`;
        ctx.fillRect(x, y, 1, 1);
      }
    }
  }, { repeat: 3 });
}

// Piel del Ignisaurio: basalto con red de grietas emisivas (albedo + emisivo).
export function hidePair() {
  const S = 256;
  // Genera las grietas una sola vez para sincronizar ambos mapas.
  const cracks = [];
  for (let k = 0; k < 22; k++) {
    const pts = [];
    let cx = Math.random() * S, cy = Math.random() * S;
    let a = Math.random() * Math.PI * 2;
    pts.push([cx, cy]);
    for (let s = 0; s < 10 + Math.random() * 8; s++) {
      a += (Math.random() - 0.5) * 1.1;
      cx += Math.cos(a) * 9; cy += Math.sin(a) * 9;
      pts.push([cx, cy]);
    }
    cracks.push(pts);
  }
  const drawBase = (ctx) => {
    const img = ctx.createImageData(S, S);
    const d = img.data;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const n = fbm(x * 0.06, y * 0.06, 4);
        const scaleMask = (Math.sin(x * 0.22 + fbm(x * 0.05, y * 0.05, 2) * 4) * Math.sin(y * 0.2) + 1) * 0.5;
        let v = 40 + n * 26 + scaleMask * 16;
        const i = (y * S + x) * 4;
        d[i] = v * 1.12; d[i + 1] = v * 0.98; d[i + 2] = v * 0.98; d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  };
  const map = canvasTexture(S, (ctx) => {
    drawBase(ctx);
    ctx.strokeStyle = 'rgba(18,12,12,0.9)';
    for (const pts of cracks) {
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
    }
  });
  const emissiveMap = canvasTexture(S, (ctx) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, S, S);
    for (const pts of cracks) {
      ctx.strokeStyle = 'rgba(255,96,34,0.95)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
    }
    // Nodos incandescentes donde se cruzan grietas.
    for (let k = 0; k < 40; k++) {
      const g = 'rgba(255,140,60,0.8)';
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(Math.random() * S, Math.random() * S, 1.2 + Math.random(), 0, Math.PI * 2);
      ctx.fill();
    }
  });
  return { map, emissiveMap };
}

// Membrana alada con venas (albedo + emisivo tenue).
export function membranePair() {
  const S = 128;
  const veins = [];
  for (let k = 0; k < 9; k++) {
    const pts = [];
    let cx = 0, cy = Math.random() * S;
    pts.push([cx, cy]);
    for (let s = 0; s < 6; s++) {
      cx += S / 6; cy += (Math.random() - 0.5) * 34;
      pts.push([cx, cy]);
    }
    veins.push(pts);
  }
  const map = canvasTexture(S, (ctx) => {
    const img = ctx.createImageData(S, S);
    const d = img.data;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const n = fbm(x * 0.07, y * 0.07, 3);
        let r = 108 + n * 40, g = 54 + n * 24, b = 42 + n * 18;
        const i = (y * S + x) * 4;
        d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    ctx.strokeStyle = 'rgba(52,22,16,0.75)';
    for (const pts of veins) {
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
    }
  });
  const emissiveMap = canvasTexture(S, (ctx) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, S, S);
    for (const pts of veins) {
      ctx.strokeStyle = 'rgba(255,90,42,0.55)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
    }
  });
  return { map, emissiveMap };
}

// Punto suave para el sistema de partículas.
export function glowDotTexture() {
  const c = makeCanvas(64);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.7)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Huella luminosa (luz guía de las escamas del coloso).
export function footprintTexture() {
  const c = makeCanvas(128);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);
  ctx.fillStyle = 'rgba(159,216,200,0.85)';
  const oval = (x, y, rx, ry, rot) => {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(rot);
    ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  };
  oval(48, 56, 14, 20, -0.25);
  oval(80, 70, 13, 18, -0.25);
  // Marcas de garras.
  ctx.fillStyle = 'rgba(159,216,200,0.6)';
  for (let i = 0; i < 3; i++) {
    oval(30 + i * 8, 34, 3, 6, -0.4 + i * 0.14);
    oval(66 + i * 8, 46, 3, 6, -0.4 + i * 0.14);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Cielo: gradiente crepuscular de ceniza.
export function skyTexture() {
  const c = document.createElement('canvas');
  c.width = 32; c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0.0, '#3d3346');
  g.addColorStop(0.42, '#6b5350');
  g.addColorStop(0.72, '#a5714f');
  g.addColorStop(0.88, '#d09168');
  g.addColorStop(1.0, '#e8a468');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 256);
  // Bandas de bruma.
  for (let k = 0; k < 40; k++) {
    const y = 130 + Math.random() * 126;
    ctx.fillStyle = `rgba(210,160,120,${0.04 + Math.random() * 0.07})`;
    ctx.fillRect(0, y, 32, 1 + Math.random() * 3);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// CAZADOR — ensamblaje articulado. Convención: el modelo mira hacia +Z y cada
// pivote de extremidad es un Group en la articulación (rotación sobre el eje).
// ---------------------------------------------------------------------------
export function createHunter(armorLevel = 1) {
  const plateTex = plateTexture();
  const clothTex = clothTexture();

  const mats = {
    plate: new THREE.MeshStandardMaterial({ map: plateTex, metalness: 0.5, roughness: 0.52 }),
    plateDark: new THREE.MeshStandardMaterial({ color: 0x3a3f46, metalness: 0.65, roughness: 0.42 }),
    cloth: new THREE.MeshStandardMaterial({ map: clothTex, roughness: 0.95, side: THREE.DoubleSide }),
    leather: new THREE.MeshStandardMaterial({ color: 0x5a4632, roughness: 0.9 }),
    trim: new THREE.MeshStandardMaterial({ color: 0x2a2118, emissive: 0xff7a3c, emissiveIntensity: 0.9, roughness: 0.6 }),
    skin: new THREE.MeshStandardMaterial({ color: 0xb08a68, roughness: 0.8 }),
  };

  const root = new THREE.Group();
  root.rotation.order = 'YXZ';
  const modelPivot = new THREE.Group();     // volteretas / esquivas
  root.add(modelPivot);

  const M = (geo, mat, p = [0, 0, 0], r = [0, 0, 0]) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(p[0], p[1], p[2]);
    mesh.rotation.set(r[0], r[1], r[2]);
    mesh.castShadow = true;
    return mesh;
  };

  // --- cadera y pelvis -------------------------------------------------------
  const hips = new THREE.Group();
  hips.position.set(0, 0.98, 0);
  modelPivot.add(hips);
  hips.add(M(new THREE.BoxGeometry(0.34, 0.22, 0.24), mats.plate, [0, 0, 0]));
  hips.add(M(new THREE.BoxGeometry(0.37, 0.07, 0.27), mats.plateDark, [0, -0.1, 0])); // cinturón

  // --- faldones (tassets) con balanceo --------------------------------------
  const tassets = [];
  for (let i = -2; i <= 2; i++) {
    const a = i * 0.45;
    const g = new THREE.Group();
    g.position.set(Math.sin(a) * 0.17, -0.12, Math.cos(a) * 0.15 - 0.02);
    g.rotation.y = a;
    const plate = M(new THREE.BoxGeometry(0.11, 0.26, 0.028), mats.plate, [0, -0.13, 0]);
    plate.rotation.x = 0.12;
    g.add(plate);
    hips.add(g);
    tassets.push(g);
  }

  // --- piernas ---------------------------------------------------------------
  function makeLeg(side) {
    const thigh = new THREE.Group();
    thigh.position.set(0.13 * side, -0.05, 0);
    hips.add(thigh);
    thigh.add(M(new THREE.BoxGeometry(0.15, 0.42, 0.17), mats.plate, [0, -0.21, 0]));
    const shin = new THREE.Group();
    shin.position.set(0, -0.44, 0);
    thigh.add(shin);
    shin.add(M(new THREE.BoxGeometry(0.12, 0.4, 0.14), mats.plateDark, [0, -0.2, 0]));
    shin.add(M(new THREE.BoxGeometry(0.14, 0.1, 0.16), mats.leather, [0, -0.06, 0.02])); // rodillera
    const foot = new THREE.Group();
    foot.position.set(0, -0.42, 0);
    shin.add(foot);
    foot.add(M(new THREE.BoxGeometry(0.13, 0.09, 0.26), mats.leather, [0, -0.03, 0.05]));
    return { thigh, shin, foot };
  }
  const legL = makeLeg(-1);
  const legR = makeLeg(1);

  // --- torso con coraza segmentada ------------------------------------------
  const torso = new THREE.Group();
  torso.position.set(0, 0.14, 0);
  hips.add(torso);
  torso.add(M(new THREE.BoxGeometry(0.37, 0.42, 0.26), mats.plate, [0, 0.2, 0]));            // peto
  torso.add(M(new THREE.BoxGeometry(0.33, 0.12, 0.28), mats.plateDark, [0, 0.36, 0.005]));   // placa alta
  torso.add(M(new THREE.BoxGeometry(0.35, 0.1, 0.28), mats.plate, [0, 0.07, 0.005]));        // placa baja
  torso.add(M(new THREE.BoxGeometry(0.3, 0.06, 0.2), mats.leather, [0, 0.46, 0]));           // cuello

  // Hombreras asimétricas (izquierda grande con púa, derecha ligera).
  const pauldronSpikes = new THREE.Group();
  const shoulderL = new THREE.Group();
  shoulderL.position.set(-0.27, 0.4, 0);
  torso.add(shoulderL);
  shoulderL.add(M(new THREE.IcosahedronGeometry(0.13, 0), mats.plate, [0, 0.04, 0], [1, 0.8, 1]));
  shoulderL.add(M(new THREE.ConeGeometry(0.035, 0.16, 6), mats.trim, [-0.05, 0.16, 0], [0, 0, 0.5]));
  const shoulderR = new THREE.Group();
  shoulderR.position.set(0.27, 0.4, 0);
  torso.add(shoulderR);
  shoulderR.add(M(new THREE.IcosahedronGeometry(0.1, 0), mats.plateDark, [0, 0.03, 0], [1, 0.75, 1]));
  // Púas del nivel 3 (visibles solo con la armadura máxima).
  shoulderL.add(pauldronSpikes);
  pauldronSpikes.add(M(new THREE.ConeGeometry(0.03, 0.22, 5), mats.trim, [0.06, 0.17, 0], [0, 0, -0.4]));
  pauldronSpikes.add(M(new THREE.ConeGeometry(0.025, 0.18, 5), mats.trim, [0, 0.2, 0.04]));
  pauldronSpikes.visible = false;

  // --- brazos ----------------------------------------------------------------
  function makeArm(side, bigHand) {
    const upper = new THREE.Group();
    upper.position.set(0, -0.02, 0);
    (side < 0 ? shoulderL : shoulderR).add(upper);
    upper.add(M(new THREE.BoxGeometry(0.09, 0.3, 0.1), mats.plateDark, [0, -0.15, 0]));
    const fore = new THREE.Group();
    fore.position.set(0, -0.31, 0);
    upper.add(fore);
    fore.add(M(new THREE.BoxGeometry(0.08, 0.28, 0.09), bigHand ? mats.plate : mats.leather, [0, -0.14, 0]));
    const hand = new THREE.Group();
    hand.position.set(0, -0.3, 0);
    fore.add(hand);
    hand.add(M(new THREE.BoxGeometry(0.075, 0.09, 0.09), mats.leather, [0, -0.035, 0]));
    return { upper, fore, hand };
  }
  const armL = makeArm(-1, false);
  const armR = makeArm(1, true);

  // Anclajes del arma: mano derecha y espalda.
  const handMount = new THREE.Group();
  handMount.rotation.set(-2.1, 0, 0);   // hoja ligeramente hacia atrás en reposo
  armR.hand.add(handMount);
  const backMount = new THREE.Group();
  backMount.position.set(-0.17, 0.24, -0.17);
  backMount.rotation.set(0.25, 0, 0.55);
  torso.add(backMount);

  // --- cabeza: casco con visera ---------------------------------------------
  const head = new THREE.Group();
  head.position.set(0, 0.5, 0.02);
  torso.add(head);
  head.add(M(new THREE.CylinderGeometry(0.06, 0.075, 0.1, 8), mats.leather, [0, 0.02, 0])); // cuello
  const headG = new THREE.Group();
  headG.position.set(0, 0.1, 0);
  head.add(headG);
  const helm = M(new THREE.SphereGeometry(0.115, 12, 8), mats.plate, [0, 0.05, 0], [1, 1.08, 1.15]);
  headG.add(helm);
  headG.add(M(new THREE.BoxGeometry(0.15, 0.028, 0.02), mats.trim, [0, 0.045, 0.108]));    // visera
  headG.add(M(new THREE.BoxGeometry(0.016, 0.1, 0.2), mats.plateDark, [0, 0.15, -0.02]));  // cresta
  headG.add(M(new THREE.BoxGeometry(0.02, 0.1, 0.02), mats.trim, [0, 0.22, -0.02]));      // remate
  headG.add(M(new THREE.BoxGeometry(0.02, 0.14, 0.09), mats.plateDark, [-0.115, 0.0, 0])); // protecciones laterales
  headG.add(M(new THREE.BoxGeometry(0.02, 0.14, 0.09), mats.plateDark, [0.115, 0.0, 0]));

  // --- capa con simulación secundaria (péndulo con resorte) ------------------
  const cape = createCape(torso, mats.cloth);

  const hunter = {
    root, modelPivot,
    parts: { hips, torso, head: headG, neckPivot: head, shoulderL, shoulderR, armL, armR, legL, legR, tassets, backMount, handMount, pauldronSpikes },
    mats,
    capeSim: cape,
  };

  applyHunterArmor(hunter, armorLevel);
  return hunter;
}

export function applyHunterArmor(hunter, level) {
  const tints = [null, 0x9aa0a8, 0xd08a3a, 0x7a5f9e];
  const trims = [null, 0x552f18, 0xff7a3c, 0xff4d6d];
  const t = tints[level] || 0x9aa0a8;
  hunter.mats.plate.color.set(t);
  hunter.mats.plate.emissive.set(trims[level] || 0xff7a3c);
  hunter.mats.plate.emissiveIntensity = level >= 3 ? 0.16 : 0.05;
  hunter.mats.trim.emissive.set(trims[level] || 0xff7a3c);
  hunter.parts.pauldronSpikes.visible = level >= 3;
  hunter.armorLevel = level;
}

// Capa: cadena de 6 eslabones con ángulo objetivo por viento/velocidad.
function createCape(torso, clothMat) {
  const anchor = new THREE.Group();
  anchor.position.set(0, 0.42, -0.16);
  torso.add(anchor);
  const segs = [];
  let parent = anchor;
  for (let i = 0; i < 6; i++) {
    const g = new THREE.Group();
    g.position.set(0, i === 0 ? 0 : -0.185, 0);
    parent.add(g);
    const w = 0.3 - i * 0.022;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, 0.21, 1, 1), clothMat);
    mesh.position.set(0, -0.1, 0);
    mesh.rotation.x = Math.PI;
    mesh.castShadow = true;
    g.add(mesh);
    segs.push(g);
    parent = g;
  }
  let t = 0;
  return {
    anchor, segs,
    update(dt, speed) {
      t += dt;
      const lift = Math.min(1, speed / 6.5);
      for (let i = 0; i < segs.length; i++) {
        const k = i / segs.length;
        const target = 0.34 + lift * (1.15 + k * 0.5) * -1;
        const sway = Math.sin(t * (3.1 + i * 0.7) + i * 0.9) * (0.06 + lift * 0.12);
        const swayZ = Math.sin(t * 2.3 + i * 0.6) * (0.03 + lift * 0.08);
        const g = segs[i];
        g.rotation.x = THREE.MathUtils.damp(g.rotation.x, target, 7, dt);
        g.rotation.y = sway * 0.5;
        g.rotation.z = swayZ;
      }
    },
  };
}

// ---------------------------------------------------------------------------
// GRAN ESPADA — hoja biselada con surco central, guarda, empuñadura y pomo.
// El nivel cambia tinte, brillo del surco y color de estela.
// ---------------------------------------------------------------------------
export function createGreatSword(level = 1) {
  const group = new THREE.Group();

  const bladeMat = new THREE.MeshStandardMaterial({ color: 0xb9c2cc, metalness: 0.85, roughness: 0.32 });
  const fullerMat = new THREE.MeshStandardMaterial({
    color: 0x20262c, emissive: 0x3a4a55, emissiveIntensity: 0.7, metalness: 0.4, roughness: 0.5,
  });
  const guardMat = new THREE.MeshStandardMaterial({ color: 0x4a3b2c, metalness: 0.7, roughness: 0.45 });
  const gripMat = new THREE.MeshStandardMaterial({ color: 0x4a3626, roughness: 0.9 });

  // Perfil de la hoja (mitad y espejo) extruido con bisel.
  const shape = new THREE.Shape();
  shape.moveTo(-0.028, 0.19);
  shape.lineTo(-0.062, 0.32);
  shape.lineTo(-0.058, 1.02);
  shape.lineTo(0.0, 1.3);
  shape.lineTo(0.058, 1.02);
  shape.lineTo(0.062, 0.32);
  shape.lineTo(0.028, 0.19);
  shape.closePath();
  const bladeGeo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.02, steps: 1,
    bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.012, bevelSegments: 2,
  });
  bladeGeo.translate(0, 0, -0.015);
  const blade = new THREE.Mesh(bladeGeo, bladeMat);
  blade.castShadow = true;
  group.add(blade);

  // Surco central emisivo (fuller) a ambos lados.
  for (const z of [0.021, -0.021]) {
    const f = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.82, 0.008), fullerMat);
    f.position.set(0, 0.66, z);
    group.add(f);
  }

  // Guarda metálica.
  const guard = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.05, 0.08), guardMat);
  guard.position.y = 0.17;
  guard.castShadow = true;
  group.add(guard);
  for (const s of [-1, 1]) {
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.1, 5), guardMat);
    tip.position.set(0.16 * s, 0.2, 0);
    tip.rotation.z = s * -0.7;
    group.add(tip);
  }

  // Empuñadura y pomo.
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.24, 8), gripMat);
  grip.position.y = 0.05;
  group.add(grip);
  for (let i = 0; i < 3; i++) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.033, 0.007, 5, 10), guardMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.0 + i * 0.085;
    group.add(ring);
  }
  const pommel = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), guardMat);
  pommel.position.y = -0.09;
  pommel.scale.set(1, 0.8, 1);
  group.add(pommel);

  // Anclas para la estela de corte.
  const tip = new THREE.Object3D();
  tip.position.set(0, 1.31, 0);
  group.add(tip);
  const base = new THREE.Object3D();
  base.position.set(0, 0.3, 0);
  group.add(base);

  const sword = {
    group, tip, base, bladeMat, fullerMat,
    trailColor: 0x9fd8c8,
    setLevel(lv) {
      const tints = { 1: 0xb9c2cc, 2: 0xc9a06a, 3: 0x8a6f9e };
      const glows = { 1: 0x4a5a66, 2: 0xff7a3c, 3: 0xff4d6d };
      bladeMat.color.set(tints[lv] || tints[1]);
      fullerMat.emissive.set(glows[lv] || glows[1]);
      fullerMat.emissiveIntensity = 0.5 + lv * 0.3;
      this.trailColor = (glows[lv] || glows[1]) === 0x4a5a66 ? 0x9fd8c8 : glows[lv];
    },
  };
  sword.setLevel(level);
  return sword;
}

// ---------------------------------------------------------------------------
// IGNISAURIO DE CENIZA — wyvern territorial. Ensamblaje jerárquico completo:
// cadera→pecho→cuello→cabeza, cola multi-segmento, 4 extremidades, alas con
// huesos articulados y membrana dinámica (vértices actualizados por frame).
// ---------------------------------------------------------------------------
export function createIgnisaurio() {
  const hide = hidePair();
  const memb = membranePair();

  const mats = {
    hide: new THREE.MeshStandardMaterial({
      map: hide.map, emissiveMap: hide.emissiveMap,
      emissive: 0xff6a2a, emissiveIntensity: 0.35, roughness: 0.85, metalness: 0.05,
    }),
    hideDark: new THREE.MeshStandardMaterial({ color: 0x2c2628, roughness: 0.9 }),
    horn: new THREE.MeshStandardMaterial({ color: 0xc9bfae, roughness: 0.55, metalness: 0.1 }),
    claw: new THREE.MeshStandardMaterial({ color: 0x8a8078, roughness: 0.4, metalness: 0.3 }),
    membrane: new THREE.MeshStandardMaterial({
      map: memb.map, emissiveMap: memb.emissiveMap, emissive: 0xff5a2a, emissiveIntensity: 0.22,
      roughness: 0.85, side: THREE.DoubleSide, transparent: true, opacity: 0.93,
    }),
    eye: new THREE.MeshBasicMaterial({ color: 0xffb054 }),
    emberCore: new THREE.MeshBasicMaterial({ color: 0xff9a4a }),
  };

  const M = (geo, mat, p = [0, 0, 0], r = [0, 0, 0], s = null) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(p[0], p[1], p[2]);
    mesh.rotation.set(r[0], r[1], r[2]);
    if (s) mesh.scale.set(s[0], s[1], s[2]);
    mesh.castShadow = true;
    return mesh;
  };

  const root = new THREE.Group();
  root.rotation.order = 'YXZ';
  const bodyPivot = new THREE.Group(); // vuelcos / tambaleos
  root.add(bodyPivot);

  // --- cadera ---------------------------------------------------------------
  const hipsG = new THREE.Group();
  hipsG.position.set(0, 1.75, -0.9);
  bodyPivot.add(hipsG);
  hipsG.add(M(new THREE.SphereGeometry(1, 12, 9), mats.hide, [0, 0, 0], [0, 0, 0], [0.95, 0.8, 1.05]));
  hipsG.add(M(new THREE.ConeGeometry(0.16, 0.5, 5), mats.horn, [0, 0.75, -0.2], [-0.3, 0, 0]));
  hipsG.add(M(new THREE.ConeGeometry(0.13, 0.42, 5), mats.horn, [0.2, 0.72, -0.45], [-0.5, 0, -0.2]));
  hipsG.add(M(new THREE.ConeGeometry(0.13, 0.42, 5), mats.horn, [-0.2, 0.72, -0.45], [-0.5, 0, 0.2]));

  // --- cola multi-segmento ---------------------------------------------------
  const tail = [];
  let parent = hipsG;
  for (let i = 0; i < 7; i++) {
    const g = new THREE.Group();
    g.position.set(0, 0.02, i === 0 ? -0.85 : -0.58);
    parent.add(g);
    const w = 0.46 - i * 0.055;
    g.add(M(new THREE.SphereGeometry(1, 8, 6), mats.hide, [0, 0, -0.26], [0, 0, 0], [w, w * 0.85, 0.4]));
    g.add(M(new THREE.ConeGeometry(0.07 + (6 - i) * 0.012, 0.3, 4), mats.horn, [0, w * 0.8, -0.2], [0.5, 0, 0]));
    tail.push(g);
    parent = g;
  }
  // Aleta terminal de la cola.
  tail[6].add(M(new THREE.ConeGeometry(0.22, 0.55, 4), mats.horn, [0, 0, -0.5], [Math.PI / 2, 0, 0], [1, 1, 0.3]));
  // Tapa para el muñón tras romper la cola.
  const tailStump = M(new THREE.ConeGeometry(0.3, 0.5, 6), mats.hideDark, [0, 0, -0.5], [Math.PI / 2, 0, 0]);
  tailStump.visible = false;
  tail[2].add(tailStump);

  // --- extremidades ----------------------------------------------------------
  function makeLeg(attach, x, y, z, scale) {
    const thigh = new THREE.Group();
    thigh.position.set(x, y, z);
    attach.add(thigh);
    thigh.add(M(new THREE.SphereGeometry(1, 8, 6), mats.hide, [0, -0.3, 0], [0, 0, 0], [0.42 * scale, 0.58 * scale, 0.5 * scale]));
    thigh.add(M(new THREE.ConeGeometry(0.09, 0.3, 4), mats.horn, [0.3 * scale, -0.2, 0.1], [0, 0, -0.9]));
    const shin = new THREE.Group();
    shin.position.set(0, -0.62 * scale, 0);
    thigh.add(shin);
    shin.add(M(new THREE.SphereGeometry(1, 8, 6), mats.hide, [0, -0.26, 0], [0, 0, 0], [0.24 * scale, 0.5 * scale, 0.28 * scale]));
    const foot = new THREE.Group();
    foot.position.set(0, -0.55 * scale, 0);
    shin.add(foot);
    foot.add(M(new THREE.BoxGeometry(0.3 * scale, 0.13, 0.46 * scale), mats.hideDark, [0, -0.05, 0.08]));
    for (let c = -1; c <= 1; c++) {
      foot.add(M(new THREE.ConeGeometry(0.05 * scale, 0.24, 4), mats.claw, [c * 0.11 * scale, -0.02, 0.32], [Math.PI / 2, 0, 0]));
    }
    return { thigh, shin, foot };
  }
  const legFL = makeLeg(bodyPivot, -0.82, 1.2, 0.35, 0.92);
  const legFR = makeLeg(bodyPivot, 0.82, 1.2, 0.35, 0.92);
  const legBL = makeLeg(bodyPivot, -0.88, 1.25, -1.0, 1.0);
  const legBR = makeLeg(bodyPivot, 0.88, 1.25, -1.0, 1.0);

  // --- pecho -----------------------------------------------------------------
  const chestG = new THREE.Group();
  chestG.position.set(0, 1.9, 1.1);
  bodyPivot.add(chestG);
  chestG.add(M(new THREE.SphereGeometry(1, 12, 9), mats.hide, [0, 0, 0], [0, 0, 0], [1.05, 0.9, 1.25]));
  // Placas pectorales.
  chestG.add(M(new THREE.BoxGeometry(0.9, 0.5, 0.5), mats.hideDark, [0, -0.25, 0.7], [0.2, 0, 0]));
  chestG.add(M(new THREE.ConeGeometry(0.15, 0.45, 5), mats.horn, [0, 0.85, 0.4], [-0.4, 0, 0]));
  chestG.add(M(new THREE.ConeGeometry(0.12, 0.4, 5), mats.horn, [0.25, 0.82, 0.2], [-0.5, 0, -0.2]));
  chestG.add(M(new THREE.ConeGeometry(0.12, 0.4, 5), mats.horn, [-0.25, 0.82, 0.2], [-0.5, 0, 0.2]));

  // --- cuello y cabeza --------------------------------------------------------
  const neck1 = new THREE.Group();
  neck1.position.set(0, 0.5, 0.8);
  neck1.rotation.x = -0.35;
  chestG.add(neck1);
  neck1.add(M(new THREE.SphereGeometry(1, 8, 6), mats.hide, [0, 0.05, 0.28], [0, 0, 0], [0.42, 0.4, 0.55]));
  const neck2 = new THREE.Group();
  neck2.position.set(0, 0.08, 0.55);
  neck1.add(neck2);
  neck2.add(M(new THREE.SphereGeometry(1, 8, 6), mats.hide, [0, 0.05, 0.26], [0, 0, 0], [0.38, 0.36, 0.5]));
  const head = new THREE.Group();
  head.position.set(0, 0.12, 0.5);
  neck2.add(head);

  // Cráneo, hocico y mandíbula abatible.
  head.add(M(new THREE.SphereGeometry(1, 10, 8), mats.hide, [0, 0, 0.1], [0, 0, 0], [0.42, 0.38, 0.55]));
  head.add(M(new THREE.BoxGeometry(0.34, 0.24, 0.55), mats.hide, [0, -0.04, 0.5]));
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.16, 0.05);
  head.add(jaw);
  jaw.add(M(new THREE.BoxGeometry(0.3, 0.13, 0.72), mats.hideDark, [0, -0.05, 0.34]));
  for (let i = 0; i < 4; i++) {
    jaw.add(M(new THREE.ConeGeometry(0.035, 0.12, 4), mats.claw, [-0.12 + i * 0.08, 0.02, 0.55 + i * 0.02], [0, 0, Math.PI]));
    head.add(M(new THREE.ConeGeometry(0.04, 0.14, 4), mats.claw, [-0.12 + i * 0.08, -0.13, 0.52 - i * 0.02], [0, 0, 0]));
  }
  // Cuernos curvados + ancla de impacto (parte dura).
  const hornGeoL = tubeFrom([[0.18, 0.12, -0.05], [0.4, 0.3, -0.3], [0.5, 0.62, -0.65], [0.4, 0.95, -0.95]], 0.07, 12, 6);
  const hornGeoR = tubeFrom([[-0.18, 0.12, -0.05], [-0.4, 0.3, -0.3], [-0.5, 0.62, -0.65], [-0.4, 0.95, -0.95]], 0.07, 12, 6);
  const hornL = M(hornGeoL, mats.horn);
  const hornR = M(hornGeoR, mats.horn);
  head.add(hornL, hornR);
  head.add(M(new THREE.ConeGeometry(0.05, 0.16, 5), mats.claw, [0.4, 0.95, -0.95], [1.9, 0, 0.4]));
  head.add(M(new THREE.ConeGeometry(0.05, 0.16, 5), mats.claw, [-0.4, 0.95, -0.95], [1.9, 0, -0.4]));
  // Ojos emisivos.
  const eyeL = M(new THREE.SphereGeometry(0.07, 8, 6), mats.eye, [-0.18, 0.1, 0.3]);
  const eyeR = M(new THREE.SphereGeometry(0.07, 8, 6), mats.eye, [0.18, 0.1, 0.3]);
  head.add(eyeL, eyeR);
  // Crestas dorsales del cráneo.
  const crest = [];
  for (let i = 0; i < 3; i++) {
    const c = M(new THREE.ConeGeometry(0.07, 0.3, 4), mats.horn, [0, 0.38 - i * 0.02, -0.12 - i * 0.16], [0.6 + i * 0.1, 0, 0]);
    head.add(c); crest.push(c);
  }
  // Escoria tras romper la cabeza (placa ennegrecida).
  const headScorch = M(new THREE.SphereGeometry(1, 10, 8),
    new THREE.MeshStandardMaterial({ color: 0x17120f, roughness: 1, transparent: true, opacity: 0.55 }),
    [0, 0, 0.15], [0, 0, 0], [0.44, 0.4, 0.56]);
  headScorch.visible = false;
  head.add(headScorch);
  // Anclas: boca (aliento) y cuerno (hitbox).
  const mouthAnchor = new THREE.Object3D();
  mouthAnchor.position.set(0, -0.1, 0.75);
  head.add(mouthAnchor);
  const hornAnchor = new THREE.Object3D();
  hornAnchor.position.set(0, 0.42, 0.05);
  head.add(hornAnchor);
  const neckAnchor = new THREE.Object3D();
  neckAnchor.position.set(0, 0.1, 0.25);
  neck2.add(neckAnchor);

  // --- alas con huesos articulados y membrana dinámica ------------------------
  function makeWing(side) { // side: -1 izquierda, +1 derecha
    const shoulder = new THREE.Group();
    shoulder.position.set(1.15 * side, 0.55, 0.1);
    chestG.add(shoulder);
    const bone1 = new THREE.Group();
    shoulder.add(bone1);
    bone1.add(M(new THREE.CylinderGeometry(0.09, 0.13, 1.7, 6), mats.hide, [0.85 * side, 0, 0], [0, 0, Math.PI / 2 * side]));
    const bone2 = new THREE.Group();
    bone2.position.set(1.7 * side, 0, 0);
    bone1.add(bone2);
    bone2.add(M(new THREE.CylinderGeometry(0.06, 0.09, 1.45, 6), mats.hide, [0.72 * side, 0, 0], [0, 0, Math.PI / 2 * side]));
    const elbowAnchor = new THREE.Object3D();
    elbowAnchor.position.set(0.85 * side, 0, 0);
    bone1.add(elbowAnchor);
    const midAnchor = new THREE.Object3D();
    midAnchor.position.set(0.72 * side, 0, 0);
    bone2.add(midAnchor);
    const tipAnchor = new THREE.Object3D();
    tipAnchor.position.set(1.45 * side, 0, 0);
    bone2.add(tipAnchor);
    // Garra en el codo.
    bone1.add(M(new THREE.ConeGeometry(0.09, 0.3, 5), mats.horn, [1.68 * side, 0.06, 0], [0, 0, side * -1.2]));
    return { shoulder, bone1, bone2, elbowAnchor, midAnchor, tipAnchor };
  }
  const wingL = makeWing(-1);
  const wingR = makeWing(1);

  // Membrana: 12 vértices (fila de anclas externa + fila de vientre estática).
  function makeMembrane(side, wing) {
    const geo = new THREE.BufferGeometry();
    const n = 12;
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const idx = [];
    for (let c = 0; c < 5; c++) {
      const a = c * 2, b = c * 2 + 1, c2 = c * 2 + 2, d = c * 2 + 3;
      idx.push(a, c2, b, c2, d, b);
    }
    geo.setIndex(idx);
    const mesh = new THREE.Mesh(geo, mats.membrane);
    mesh.frustumCulled = false;
    chestG.add(mesh);
    const bodyAnchors = [
      new THREE.Object3D(), new THREE.Object3D(),
    ];
    bodyAnchors[0].position.set(0.95 * side, 0.18, -0.3);   // anclaje alto trasero
    bodyAnchors[1].position.set(0.85 * side, -0.12, 0.5);   // anclaje bajo delantero
    chestG.add(bodyAnchors[0], bodyAnchors[1]);
    // Fila de vientre (estática, en espacio local del pecho).
    const belly = [];
    for (let i = 0; i < 6; i++) {
      belly.push(new THREE.Vector3(0.62 * side, 0.05, -0.35 + i * 0.17));
    }
    const v = new THREE.Vector3();
    const update = () => {
      const pos = geo.attributes.position;
      // Fila externa: cadera del ala, codo, mitad del hueso 2, punta, vientre.
      wing.shoulder.getWorldPosition(v); chestG.worldToLocal(v); pos.setXYZ(0, v.x, v.y, v.z);
      wing.elbowAnchor.getWorldPosition(v); chestG.worldToLocal(v); pos.setXYZ(2, v.x, v.y, v.z);
      wing.midAnchor.getWorldPosition(v); chestG.worldToLocal(v); pos.setXYZ(4, v.x, v.y, v.z);
      wing.tipAnchor.getWorldPosition(v); chestG.worldToLocal(v); pos.setXYZ(6, v.x, v.y, v.z);
      wing.tipAnchor.getWorldPosition(v); chestG.worldToLocal(v); v.y -= 0.02; pos.setXYZ(8, v.x, v.y - 0.1, v.z - 0.1);
      bodyAnchors[1].getWorldPosition(v); chestG.worldToLocal(v); pos.setXYZ(10, v.x, v.y, v.z);
      // Fila interna (vientre).
      for (let i = 0; i < 6; i++) pos.setXYZ(i * 2 + 1, belly[i].x, belly[i].y, belly[i].z);
      pos.needsUpdate = true;
      geo.computeVertexNormals();
    };
    return { mesh, update };
  }
  const membraneL = makeMembrane(-1, wingL);
  const membraneR = makeMembrane(1, wingR);

  // Núcleo de brasa asomando entre las placas del pecho.
  const emberCore = M(new THREE.IcosahedronGeometry(0.3, 1), mats.emberCore, [0, -0.1, 1.15]);
  chestG.add(emberCore);

  const model = {
    root, bodyPivot, mats,
    parts: {
      hipsG, chestG, neck1, neck2, head, jaw, hornL, hornR, eyeL, eyeR, crest, headScorch,
      mouthAnchor, hornAnchor, neckAnchor, tail, tailStump,
      legFL, legFR, legBL, legBR, wingL, wingR, membraneL, membraneR, emberCore,
    },
    // Estado de rotura (lo consume la IA).
    broken: { cuerno: false, cabeza: false, cola: false, alaIzq: false, alaDer: false, patas: false },
    updateMembranes() { membraneL.update(); membraneR.update(); },
    setEyeGlow(k) {
      // k: 1 normal · >1 enfadado · <1 agotado
      mats.eye.color.setRGB(1, 0.69 * Math.min(1, k), 0.33 * Math.min(1, k));
      if (k > 1) mats.eye.color.setRGB(1, 0.25, 0.12);
      eyeL.scale.setScalar(0.8 + 0.25 * k);
      eyeR.scale.setScalar(0.8 + 0.25 * k);
    },
    setCrackGlow(k) {
      mats.hide.emissiveIntensity = k;
      mats.membrane.emissiveIntensity = 0.15 + k * 0.25;
      emberCore.scale.setScalar(0.85 + k * 0.2);
    },
  };
  model.setEyeGlow(1);
  return model;
}

// Roturas visuales de partes: mutan el modelo de forma permanente.
export function applyMonsterBreak(model, part) {
  const P = model.parts, B = model.broken;
  switch (part) {
    case 'cuerno':
      P.hornR.visible = false;
      break;
    case 'cabeza':
      P.headScorch.visible = true;
      if (P.crest.length) P.crest[2].visible = false;
      break;
    case 'cola':
      for (let i = 3; i < P.tail.length; i++) P.tail[i].visible = false;
      P.tailStump.visible = true;
      break;
    case 'alaIzq':
    case 'alaDer': {
      const mem = part === 'alaIzq' ? P.membraneL : P.membraneR;
      mem.mesh.material = mem.mesh.material.clone();
      mem.mesh.material.opacity = 0.5;
      mem.mesh.scale.set(0.85, 1, 0.6);
      break;
    }
    case 'patas':
      for (const leg of [P.legFL, P.legFR, P.legBL, P.legBR]) {
        leg.foot.children[0].material = model.mats.hideDark;
      }
      break;
  }
  B[part] = true;
}

// ---------------------------------------------------------------------------
// ENTORNO — árboles, rocas, faro en ruinas, campamento, hierba y utilidades.
// ---------------------------------------------------------------------------
export function createTreeGeometries() {
  // Fresno de ceniza: tronco estriado + ramas + copa por capas.
  const trunk = xform(new THREE.CylinderGeometry(0.15, 0.32, 2.6, 7), [0, 1.3, 0]);
  paintGeom(trunk, 0x4d3d2e, 0.12);
  const brA = xform(new THREE.CylinderGeometry(0.05, 0.1, 1.2, 5), [0.4, 2.4, 0.1], [0, 0, -0.8]);
  const brB = xform(new THREE.CylinderGeometry(0.04, 0.09, 1.1, 5), [-0.35, 2.6, -0.1], [0, 0, 0.9]);
  paintGeom(brA, 0x453527, 0.1);
  paintGeom(brB, 0x453527, 0.1);
  const canopyGeos = [];
  const blobSpots = [[0, 3.4, 0, 0.95], [0.55, 3.0, 0.25, 0.7], [-0.55, 3.1, -0.2, 0.72], [0.1, 3.9, -0.15, 0.6]];
  const blobTones = [0x3d5738, 0x47633f, 0x354d31, 0x527247];
  blobSpots.forEach((s, i) => {
    const g = xform(new THREE.IcosahedronGeometry(s[3], 1), [s[0], s[1], s[2]], [0, 0, 0], [1, 0.62, 1]);
    paintGeom(g, blobTones[i], 0.14);
    canopyGeos.push(g);
  });
  const treeA = mergeGeoms([trunk, brA, brB, ...canopyGeos]);

  // Espira calcinada: tronco retorcido sin copa.
  const s1 = xform(new THREE.CylinderGeometry(0.3, 0.44, 2.2, 7), [0, 1.1, 0], [0.1, 0, 0]);
  const s2 = xform(new THREE.CylinderGeometry(0.17, 0.3, 2.0, 6), [0.12, 3.0, 0.05], [-0.08, 1.0, 0.12]);
  const s3 = xform(new THREE.CylinderGeometry(0.05, 0.17, 1.9, 6), [0.05, 4.8, -0.06], [0.12, 1.9, -0.1]);
  [s1, s2, s3].forEach(s => paintGeom(s, 0x2b2422, 0.16));
  const ember = xform(new THREE.IcosahedronGeometry(0.06, 0), [0.1, 4.0, 0.1]);
  paintGeom(ember, 0x9a4a2a, 0);
  const treeB = mergeGeoms([s1, s2, s3, ember]);
  return [treeA, treeB];
}

export function createRockGeometries() {
  const tones = [0x6b655e, 0x77716a, 0x59544e];
  return tones.map((tone, k) => {
    const g = new THREE.IcosahedronGeometry(1, 1).toNonIndexed();
    const pos = g.attributes.position;
    const v = new THREE.Vector3();
    const rnd = mulberry32(100 + k * 17);
    for (let i = 0; i < pos.count; i++) {
      v.set(pos.getX(i), pos.getY(i), pos.getZ(i));
      const n = fbm(v.x * 1.7 + k * 9, v.y * 1.7 + v.z * 1.3, 3);
      v.multiplyScalar(0.72 + n * 0.55);
      // Aplastar la base para que "asiente" en el suelo.
      if (v.y < 0) v.y *= 0.55;
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    paintGeom(g, tone, 0.1);
    return g;
  });
}

// Faro de contención en ruinas, cubierto de musgo, con brasas aún vivas.
export function createRuinBeacon() {
  const group = new THREE.Group();
  const stoneGeos = [];
  const stone = 0x8a8578;

  const base = xform(new THREE.CylinderGeometry(2.5, 3.1, 1.2, 12, 1, false, 0, 5.2), [0, 0.6, 0]);
  paintGeom(base, stone, 0.12);
  stoneGeos.push(base);

  const shaft = xform(new THREE.CylinderGeometry(1.35, 2.15, 5.4, 14, 5, true, 0.6, 4.7), [0, 4.2, 0]);
  paintGeom(shaft, stone, 0.1);
  stoneGeos.push(shaft);

  const rim = xform(new THREE.TorusGeometry(1.42, 0.3, 6, 12, 4.7), [0, 6.9, 0], [-Math.PI / 2, 0, 0]);
  paintGeom(rim, 0x7d786c, 0.1);
  stoneGeos.push(rim);

  const platform = xform(new THREE.CylinderGeometry(1.6, 1.6, 0.35, 12), [0, 7.05, 0]);
  paintGeom(platform, 0x6f6a5f, 0.1);
  stoneGeos.push(platform);

  // Musgo: bandas y parches adheridos a la piedra.
  for (const y of [1.6, 2.7, 3.9]) {
    const r = 2.15 - (y - 1.1) * 0.15;
    const band = xform(new THREE.TorusGeometry(r, 0.14, 5, 14, Math.PI * (0.7 + Math.random() * 0.8)), [0, y, 0], [-Math.PI / 2, 0, Math.random() * 3]);
    paintGeom(band, 0x51724a, 0.18);
    stoneGeos.push(band);
  }
  const rnd = mulberry32(77);
  for (let k = 0; k < 7; k++) {
    const a = rnd() * Math.PI * 2;
    const y = 1.4 + rnd() * 3.4;
    const r = 2.15 - (y - 1.1) * 0.15;
    const blob = xform(new THREE.IcosahedronGeometry(0.28 + rnd() * 0.3, 1),
      [Math.cos(a) * r, y, Math.sin(a) * r], [0, 0, 0], [1, 0.7, 0.6]);
    paintGeom(blob, 0x5a7d4a, 0.2);
    stoneGeos.push(blob);
  }

  const stoneMesh = new THREE.Mesh(mergeGeoms(stoneGeos),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }));
  stoneMesh.castShadow = true;
  stoneMesh.receiveShadow = true;
  group.add(stoneMesh);

  // Brasas del pebetero (el faro "sigue vivo" apenas).
  const brazier = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.3, 0.42, 8),
    new THREE.MeshStandardMaterial({ color: 0x3a332c, metalness: 0.5, roughness: 0.6 }));
  brazier.position.y = 7.4;
  group.add(brazier);
  const emberCore = new THREE.Mesh(new THREE.IcosahedronGeometry(0.3, 1),
    new THREE.MeshBasicMaterial({ color: 0xff9a4a }));
  emberCore.position.y = 7.6;
  group.add(emberCore);

  const brazierAnchor = new THREE.Object3D();
  brazierAnchor.position.y = 7.7;
  group.add(brazierAnchor);

  return { group, brazierAnchor, emberCore };
}

// Campamento del Gremio: tienda, caja de suministros y hoguera.
export function createCamp() {
  const group = new THREE.Group();
  const cloth = new THREE.MeshStandardMaterial({ color: 0x4a5240, roughness: 0.95, flatShading: true });
  const wood = new THREE.MeshStandardMaterial({ color: 0x5c4a33, roughness: 0.9 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x2f2a24, roughness: 0.8, metalness: 0.3 });

  // Tienda.
  const tent = new THREE.Mesh(new THREE.ConeGeometry(1.75, 2.0, 5), cloth);
  tent.position.set(-1.4, 1.0, 0);
  tent.rotation.y = 0.4;
  tent.castShadow = true;
  group.add(tent);
  for (const s of [-1, 1]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 6), wood);
    pole.position.set(-1.4 + s * 0.5, 1.2, 0.4);
    pole.rotation.z = s * -0.35;
    group.add(pole);
  }

  // Caja de suministros (interactable: forja).
  const box = new THREE.Group();
  const boxBody = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.6, 0.62), wood);
  boxBody.position.y = 0.3;
  boxBody.castShadow = true;
  box.add(boxBody);
  const boxLid = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.16, 0.66), dark);
  boxLid.position.y = 0.62;
  box.add(boxLid);
  for (const s of [-1, 1]) {
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.66, 0.7), dark);
    strap.position.set(s * 0.3, 0.32, 0);
    box.add(strap);
  }
  box.position.set(1.3, 0, 0.3);
  box.rotation.y = -0.5;
  group.add(box);
  const boxAnchor = new THREE.Object3D();
  boxAnchor.position.set(1.3, 0.5, 0.3);
  group.add(boxAnchor);

  // Hoguera.
  const fireAnchor = new THREE.Object3D();
  fireAnchor.position.set(0.2, 0.15, -1.2);
  group.add(fireAnchor);
  const rnd = mulberry32(5);
  for (let k = 0; k < 6; k++) {
    const a = (k / 6) * Math.PI * 2;
    const st = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16 + rnd() * 0.07, 0),
      new THREE.MeshStandardMaterial({ color: 0x6b655e, roughness: 1, flatShading: true }));
    st.position.set(0.2 + Math.cos(a) * 0.55, 0.1, -1.2 + Math.sin(a) * 0.55);
    st.castShadow = true;
    group.add(st);
  }
  for (const rz of [0.5, -0.5]) {
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.8, 6), wood);
    log.position.set(0.2, 0.12, -1.2);
    log.rotation.set(Math.PI / 2, 0, rz);
    group.add(log);
  }
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.5, 6),
    new THREE.MeshBasicMaterial({ color: 0xffa050, transparent: true, opacity: 0.9 }));
  flame.position.set(0.2, 0.35, -1.2);
  group.add(flame);

  // Estandarte del Gremio.
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 3.4, 6), wood);
  post.position.set(-2.6, 1.7, -1.0);
  post.castShadow = true;
  group.add(post);
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.55),
    new THREE.MeshStandardMaterial({ color: 0x9fd8c8, roughness: 1, side: THREE.DoubleSide }));
  flag.position.set(-2.05, 3.0, -1.0);
  group.add(flag);

  return { group, boxAnchor, fireAnchor, flame };
}

// Hierba: dos quads cruzados, curvados y con degradado de color.
export function createGrassGeometry() {
  const bend = (geo) => {
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const t = pos.getY(i) / 0.6;
      pos.setZ(i, pos.getZ(i) + t * t * 0.16);
      pos.setX(i, pos.getX(i) * (1 - t * 0.45));
    }
    geo.computeVertexNormals();
    return geo;
  };
  const a = bend(new THREE.PlaneGeometry(0.055, 0.6, 1, 2));
  a.translate(0, 0.3, 0);
  const b = a.clone();
  b.rotateY(Math.PI / 2.4);
  const g = mergeGeoms([a, b]);
  paintGradientY(g, 0x2e4632, 0x8fbf72, 0, 0.6);
  return g;
}

// Huella luminosa de Éter (decal aditivo).
export function createTrackDecal(footprintTex) {
  const geo = new THREE.PlaneGeometry(1.2, 0.9);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: footprintTex, transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  return new THREE.Mesh(geo, mat);
}

// Anillo de onda expansiva.
export function createShockwaveRing() {
  const geo = new THREE.TorusGeometry(1, 0.06, 6, 42);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    color: 0xffa96a, transparent: true, opacity: 0.8,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
  });
  return new THREE.Mesh(geo, mat);
}

// Trampa de choque del Gremio.
export function createTrapMesh() {
  const group = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.07, 14),
    new THREE.MeshStandardMaterial({ color: 0x2a2d33, metalness: 0.6, roughness: 0.5 }));
  base.position.y = 0.04;
  group.add(base);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.85, 0.035, 6, 28),
    new THREE.MeshBasicMaterial({ color: 0x9fd8c8 }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.09;
  group.add(ring);
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    const pylon = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.34, 5),
      new THREE.MeshStandardMaterial({ color: 0x3a3f46, metalness: 0.7, roughness: 0.4 }));
    pylon.position.set(Math.cos(a) * 0.8, 0.18, Math.sin(a) * 0.8);
    group.add(pylon);
  }
  return group;
}

