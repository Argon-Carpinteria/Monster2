// ============================================================================
// Caza del Éter: Umbral de Ceniza — world.js
// El Valle de Brasa: terreno con heightmap analítico y normales, cielo
// crepuscular, vegetación instanciada, hierba con viento en el shader,
// faro en ruinas, campamento, partículas con pooling, ondas de choque y
// huellas de Éter con luces guía (scoutflies).
// ============================================================================

import * as THREE from 'three';
import * as PM from './proceduralModels.js';

export const ZONE_RADIUS = 96;
export const CAMP_POS = new THREE.Vector3(6, 0, -40);
export const BEACON_POS = new THREE.Vector3(-45, 0, 38);
const TERRAIN_SIZE = 230;

// Altura analítica del terreno (la misma función alimenta malla y colisión).
export function terrainHeight(x, z) {
  const d = Math.hypot(x, z);
  const rim = THREE.MathUtils.smoothstep(d, 68, 106);
  let h = (PM.fbm(x * 0.02 + 7.3, z * 0.02 + 3.1, 4) - 0.5) * 11;
  h += (PM.fbm(x * 0.008 + 3.7, z * 0.008 + 9.2, 3) - 0.5) * 6;
  // El centro del valle es más llano (arena de combate legible).
  h *= 0.4 + 0.6 * THREE.MathUtils.smoothstep(d, 16, 46);
  // Cordillera que cierra el valle por todos los flancos.
  h += rim * rim * 30;
  // Hundimiento suave del campamento.
  const dc = Math.hypot(x - CAMP_POS.x, z - CAMP_POS.z);
  h -= Math.max(0, 1 - dc / 26) * 1.1;
  return h;
}

// ---------------------------------------------------------------------------
// Pool de partículas: un solo THREE.Points con atributos por partícula.
// ---------------------------------------------------------------------------
class ParticlePool {
  constructor(scene, tex, count, additive) {
    this.n = count;
    this.cursor = 0;
    // Estado de simulación.
    this.px = new Float32Array(count); this.py = new Float32Array(count); this.pz = new Float32Array(count);
    this.vx = new Float32Array(count); this.vy = new Float32Array(count); this.vz = new Float32Array(count);
    this.life = new Float32Array(count); this.maxLife = new Float32Array(count);
    this.s0 = new Float32Array(count); this.s1 = new Float32Array(count);
    this.c0r = new Float32Array(count); this.c0g = new Float32Array(count); this.c0b = new Float32Array(count);
    this.c1r = new Float32Array(count); this.c1g = new Float32Array(count); this.c1b = new Float32Array(count);
    this.grav = new Float32Array(count); this.drag = new Float32Array(count);

    const geo = new THREE.BufferGeometry();
    this.aPos = new Float32Array(count * 3);
    this.aCol = new Float32Array(count * 3);
    this.aSize = new Float32Array(count);
    this.aAlpha = new Float32Array(count);
    for (let i = 0; i < count; i++) this.aPos[i * 3 + 1] = -999;
    geo.setAttribute('position', new THREE.BufferAttribute(this.aPos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.aCol, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.aSize, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.aAlpha, 1));

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uTex: { value: tex } },
      vertexShader: `
        attribute vec3 aColor; attribute float aSize; attribute float aAlpha;
        varying vec3 vColor; varying float vAlpha;
        void main() {
          vColor = aColor; vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * (240.0 / max(1.0, -mv.z));
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D uTex; varying vec3 vColor; varying float vAlpha;
        void main() {
          vec4 t = texture2D(uTex, gl_PointCoord);
          gl_FragColor = vec4(vColor, t.a * vAlpha);
          if (gl_FragColor.a < 0.01) discard;
        }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.geo = geo;
  }

  spawn(o) {
    const i = this.cursor;
    this.cursor = (i + 1) % this.n;
    this.px[i] = o.x; this.py[i] = o.y; this.pz[i] = o.z;
    this.vx[i] = o.vx || 0; this.vy[i] = o.vy || 0; this.vz[i] = o.vz || 0;
    this.maxLife[i] = this.life[i] = o.life || 1;
    this.s0[i] = o.s0 != null ? o.s0 : 0.2; this.s1[i] = o.s1 != null ? o.s1 : this.s0[i];
    const c0 = new THREE.Color(o.color0 != null ? o.color0 : 0xffffff);
    const c1 = new THREE.Color(o.color1 != null ? o.color1 : o.color0 != null ? o.color0 : 0xffffff);
    this.c0r[i] = c0.r; this.c0g[i] = c0.g; this.c0b[i] = c0.b;
    this.c1r[i] = c1.r; this.c1g[i] = c1.g; this.c1b[i] = c1.b;
    this.grav[i] = o.grav != null ? o.grav : -4;
    this.drag[i] = o.drag != null ? o.drag : 0.6;
  }

  update(dt) {
    const n = this.n;
    for (let i = 0; i < n; i++) {
      if (this.life[i] <= 0) { this.aAlpha[i] = 0; continue; }
      this.life[i] -= dt;
      if (this.life[i] <= 0) { this.aAlpha[i] = 0; this.aPos[i * 3 + 1] = -999; continue; }
      this.vy[i] += this.grav[i] * dt;
      const dr = Math.max(0, 1 - this.drag[i] * dt);
      this.vx[i] *= dr; this.vy[i] *= dr; this.vz[i] *= dr;
      this.px[i] += this.vx[i] * dt; this.py[i] += this.vy[i] * dt; this.pz[i] += this.vz[i] * dt;
      const t = 1 - this.life[i] / this.maxLife[i];
      const fadeIn = Math.min(1, t * 6);
      this.aAlpha[i] = fadeIn * (1 - t * t);
      this.aSize[i] = this.s0[i] + (this.s1[i] - this.s0[i]) * t;
      this.aPos[i * 3] = this.px[i]; this.aPos[i * 3 + 1] = this.py[i]; this.aPos[i * 3 + 2] = this.pz[i];
      this.aCol[i * 3] = this.c0r[i] + (this.c1r[i] - this.c0r[i]) * t;
      this.aCol[i * 3 + 1] = this.c0g[i] + (this.c1g[i] - this.c0g[i]) * t;
      this.aCol[i * 3 + 2] = this.c0b[i] + (this.c1b[i] - this.c0b[i]) * t;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.aColor.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
    this.geo.attributes.aAlpha.needsUpdate = true;
  }
}

// ---------------------------------------------------------------------------
// World
// ---------------------------------------------------------------------------
export class World {
  constructor(scene, quality = 'high') {
    this.scene = scene;
    this.quality = quality;
    this.colliders = [];          // { x, z, r, top } para cámara y jugador
    this.time = 0;

    scene.fog = new THREE.Fog(0xb3835e, 60, 235);
    scene.background = new THREE.Color(0x8f6a52);

    this.#buildSky(scene);
    this.#buildTerrain(scene);
    this.#buildVegetation(scene);
    this.#buildGrass(scene);
    this.#buildRuins(scene);
    this.#buildCamp(scene);
    this.#buildParticles(scene);

    // Huellas de Éter + luces guía.
    this.tracks = [];
    this.tracksInspected = 0;
    this.footprintTex = PM.footprintTexture();
    this.#buildScoutflies();

    // Río de luces guía hacia el objetivo.
    this.guide = { active: false, from: new THREE.Vector3(), to: new THREE.Vector3(), t: 0, dur: 6 };

    // Trampa de choque.
    this.trap = null;

    // Escorchados del aliento ígneo.
    this.scorches = [];
    const scorchGeo = new THREE.CircleGeometry(0.85, 10);
    scorchGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(scorchGeo, new THREE.MeshBasicMaterial({
        color: 0x161210, transparent: true, opacity: 0, depthWrite: false,
      }));
      m.visible = false;
      m.renderOrder = 2;
      scene.add(m);
      this.scorches.push(m);
    }
    this.scorchIdx = 0;
  }

  // --- construcción del mundo -----------------------------------------------
  #buildSky(scene) {
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(330, 24, 14),
      new THREE.MeshBasicMaterial({ map: PM.skyTexture(), side: THREE.BackSide, fog: false, depthWrite: false })
    );
    scene.add(sky);
    this.sky = sky;
  }

  #buildTerrain(scene) {
    const geo = new THREE.PlaneGeometry(TERRAIN_SIZE, TERRAIN_SIZE, 112, 112);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, terrainHeight(pos.getX(i), pos.getZ(i)));
    }
    geo.computeVertexNormals();
    const tex = PM.groundTexture();
    const mat = new THREE.MeshStandardMaterial({
      map: tex, bumpMap: tex, bumpScale: 0.3, roughness: 0.96, metalness: 0.02,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    scene.add(mesh);
    this.terrain = mesh;
  }

  #placeInstances(inst, count, rnd, opts) {
    // Coloca instancias evitando el claro central, campamento y faro.
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const v = new THREE.Vector3();
    const s = new THREE.Vector3();
    let placed = 0, guard = 0;
    while (placed < count && guard++ < count * 40) {
      const a = rnd() * Math.PI * 2;
      const r = opts.rMin + Math.sqrt(rnd()) * (opts.rMax - opts.rMin);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const dc = Math.hypot(x - CAMP_POS.x, z - CAMP_POS.z);
      const db = Math.hypot(x - BEACON_POS.x, z - BEACON_POS.z);
      if (dc < 17 || db < 16) continue;
      // Evitar fuertes pendientes.
      if (Math.abs(terrainHeight(x + 2, z) - terrainHeight(x - 2, z)) > 2.4) continue;
      if (Math.abs(terrainHeight(x, z + 2) - terrainHeight(x, z - 2)) > 2.4) continue;
      const y = terrainHeight(x, z);
      const scale = opts.sMin + rnd() * (opts.sMax - opts.sMin);
      q.setFromEuler(new THREE.Euler(0, rnd() * Math.PI * 2, 0));
      v.set(x, y - 0.15, z);
      s.set(scale, scale * (0.9 + rnd() * 0.25), scale);
      m.compose(v, q, s);
      inst.setMatrixAt(placed, m);
      if (opts.collider) {
        this.colliders.push({ x, z, r: opts.collider * scale, top: y + opts.height * scale });
      }
      placed++;
    }
    inst.count = placed;
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = this.quality !== 'low';
    inst.receiveShadow = false;
    this.scene.add(inst);
  }

  #buildVegetation(scene) {
    const rnd = PM.mulberry32(20260101);
    const treeGeos = PM.createTreeGeometries();
    const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    const rockGeos = PM.createRockGeometries();
    const rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true });

    this.trees = [
      new THREE.InstancedMesh(treeGeos[0], treeMat, 85),
      new THREE.InstancedMesh(treeGeos[1], treeMat, 45),
    ];
    this.#placeInstances(this.trees[0], 85, rnd, { rMin: 22, rMax: 92, sMin: 0.8, sMax: 1.5, collider: 0.42, height: 4 });
    this.#placeInstances(this.trees[1], 45, rnd, { rMin: 24, rMax: 92, sMin: 0.9, sMax: 1.7, collider: 0.36, height: 5.5 });

    this.rocks = rockGeos.map((g, i) => {
      const inst = new THREE.InstancedMesh(g, rockMat, 26);
      this.#placeInstances(inst, 26, rnd, { rMin: 18, rMax: 94, sMin: 0.5, sMax: 1.9, collider: 0.85, height: 1.4 });
      return inst;
    });
  }

  #buildGrass(scene) {
    this.grassTime = { value: 0 };
    const counts = { low: 650, medium: 1500, high: 2500 };
    const count = counts[this.quality] || 1500;
    const geo = PM.createGrassGeometry();
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 1, side: THREE.DoubleSide,
    });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = this.grassTime;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nattribute float aPhase;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float swayA = sin(uTime * 1.9 + aPhase * 6.2831 + position.x * 2.0) * 0.5 + 0.5;
          transformed.x += swayA * 0.16 * transformed.y;
          transformed.z += cos(uTime * 1.25 + aPhase * 6.2831) * 0.1 * transformed.y;`);
    };
    const inst = new THREE.InstancedMesh(geo, mat, count);
    const phases = new Float32Array(count);
    const rnd = PM.mulberry32(9911);
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const v = new THREE.Vector3();
    const s = new THREE.Vector3();
    let placed = 0, guard = 0;
    while (placed < count && guard++ < count * 30) {
      const a = rnd() * Math.PI * 2;
      const r = 4 + Math.sqrt(rnd()) * 74;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (Math.abs(terrainHeight(x + 1.5, z) - terrainHeight(x - 1.5, z)) > 1.4) continue;
      if (Math.abs(terrainHeight(x, z + 1.5) - terrainHeight(x, z - 1.5)) > 1.4) continue;
      const sc = 0.7 + rnd() * 0.9;
      q.setFromEuler(new THREE.Euler(0, rnd() * Math.PI, 0));
      v.set(x, terrainHeight(x, z) - 0.02, z);
      s.set(sc, sc * (0.8 + rnd() * 0.5), sc);
      m.compose(v, q, s);
      inst.setMatrixAt(placed, m);
      phases[placed] = rnd();
      placed++;
    }
    inst.count = placed;
    geo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = false;
    scene.add(inst);
    this.grass = inst;
  }

  #buildRuins(scene) {
    // Faro principal.
    const beacon = PM.createRuinBeacon();
    const by = terrainHeight(BEACON_POS.x, BEACON_POS.z);
    beacon.group.position.set(BEACON_POS.x, by - 0.4, BEACON_POS.z);
    scene.add(beacon.group);
    this.beacon = beacon;
    this.colliders.push({ x: BEACON_POS.x, z: BEACON_POS.z, r: 3.2, top: by + 8 });
    this.beaconLight = new THREE.PointLight(0xff8a4a, 2.4, 24, 1.8);
    this.beaconLight.position.set(BEACON_POS.x, by + 7.6, BEACON_POS.z);
    scene.add(this.beaconLight);

    // Pilares caídos dispersos.
    const rnd = PM.mulberry32(3141);
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x8a8578, roughness: 0.95, flatShading: true });
    for (let k = 0; k < 5; k++) {
      const a = rnd() * Math.PI * 2;
      const r = 30 + rnd() * 50;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const y = terrainHeight(x, z);
      const h = 1.6 + rnd() * 2.2;
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.68, h, 9, 1, false, 0, 4.4), pillarMat);
      p.position.set(x, y + h * 0.4, z);
      p.rotation.set(rnd() * 0.16 - 0.08, rnd() * 3, rnd() * 0.2 - 0.1);
      p.castShadow = true;
      scene.add(p);
      this.colliders.push({ x, z, r: 0.8, top: y + h });
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 0.3, 9), pillarMat);
      cap.position.set(x + 1.2 + rnd(), terrainHeight(x + 1.2 + rnd(), z + 1) + 0.15, z + 1);
      cap.rotation.z = Math.PI / 2.1;
      cap.castShadow = true;
      scene.add(cap);
    }
  }

  #buildCamp(scene) {
    const camp = PM.createCamp();
    const cy = terrainHeight(CAMP_POS.x, CAMP_POS.z);
    camp.group.position.set(CAMP_POS.x, cy, CAMP_POS.z);
    scene.add(camp.group);
    this.camp = camp;
    this.campFireLight = new THREE.PointLight(0xff9a50, 1.8, 17, 1.8);
    this.campFireLight.position.set(CAMP_POS.x + 0.2, cy + 0.9, CAMP_POS.z - 1.2);
    scene.add(this.campFireLight);
    this.campBoxWorld = new THREE.Vector3();
    camp.boxAnchor.getWorldPosition(this.campBoxWorld);
  }

  #buildParticles(scene) {
    const dot = PM.glowDotTexture();
    this.fx = new ParticlePool(scene, dot, 720, true);     // aditivas: brasas, chispas, fuego
    this.smoke = new ParticlePool(scene, dot, 420, false);  // normales: polvo, humo, escombros
    this.shockwaves = [];
    for (let i = 0; i < 6; i++) {
      const ring = PM.createShockwaveRing();
      ring.visible = false;
      ring.frustumCulled = false;
      scene.add(ring);
      this.shockwaves.push({ mesh: ring, active: false, t: 0, dur: 0.8, maxR: 9 });
    }
  }

  #buildScoutflies() {
    // Un único Points para todas las luciérnagas guía de las huellas.
    const MAXTRACKS = 8, FLIES = 5;
    this.flyCount = MAXTRACKS * FLIES;
    const geo = new THREE.BufferGeometry();
    this.flyPos = new Float32Array(this.flyCount * 3);
    for (let i = 0; i < this.flyCount; i++) this.flyPos[i * 3 + 1] = -999;
    geo.setAttribute('position', new THREE.BufferAttribute(this.flyPos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0x9fd8c8, size: 0.14, sizeAttenuation: true,
      map: PM.glowDotTexture(), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.flies = new THREE.Points(geo, mat);
    this.flies.frustumCulled = false;
    this.scene.add(this.flies);
    this.FLIES_PER_TRACK = FLIES;
  }

  // --- consultas -------------------------------------------------------------
  heightAt(x, z) {
    return terrainHeight(x, z);
  }

  normalAt(x, z, out = new THREE.Vector3()) {
    const e = 0.6;
    const dx = (terrainHeight(x + e, z) - terrainHeight(x - e, z)) / (2 * e);
    const dz = (terrainHeight(x, z + e) - terrainHeight(x, z - e)) / (2 * e);
    return out.set(-dx, 1, -dz).normalize();
  }

  getCameraColliders() {
    return this.colliders;
  }

  // Empuja una posición fuera de los colisionadores cilíndricos.
  resolveColliders(pos, radius) {
    for (const c of this.colliders) {
      const dx = pos.x - c.x, dz = pos.z - c.z;
      const d2 = dx * dx + dz * dz;
      const rr = c.r + radius;
      if (d2 < rr * rr && d2 > 0.00001) {
        const d = Math.sqrt(d2);
        pos.x = c.x + (dx / d) * rr;
        pos.z = c.z + (dz / d) * rr;
      }
    }
    // Muro invisible del valle.
    const d = Math.hypot(pos.x, pos.z);
    if (d > ZONE_RADIUS) {
      pos.x *= ZONE_RADIUS / d;
      pos.z *= ZONE_RADIUS / d;
    }
  }

  // --- efectos de partículas --------------------------------------------------
  // Tipos: 'spark' 'dust' 'smoke' 'ember' 'chunk' 'jade' 'heal' 'fire'
  spawnBurst(kind, pos, opts = {}) {
    const count = opts.count || 12;
    const R = (a, b) => a + Math.random() * (b - a);
    for (let k = 0; k < count; k++) {
      const a = Math.random() * Math.PI * 2;
      const up = Math.random();
      let o;
      switch (kind) {
        case 'spark':
          o = { color0: 0xffd9a0, color1: 0xff5a1a, life: R(0.25, 0.55), s0: R(0.08, 0.16), s1: 0.02,
            vx: Math.cos(a) * R(1.5, 6), vy: R(1, 6), vz: Math.sin(a) * R(1.5, 6), grav: -9, drag: 0.9 };
          break;
        case 'dust':
          o = { color0: 0x8a7f70, color1: 0x5c544c, life: R(0.5, 1.1), s0: R(0.4, 0.7), s1: R(0.9, 1.4),
            vx: Math.cos(a) * R(0.4, 1.6), vy: R(0.4, 1.6), vz: Math.sin(a) * R(0.4, 1.6), grav: -0.6, drag: 1.4 };
          break;
        case 'smoke':
          o = { color0: 0x4a4440, color1: 0x2a2522, life: R(0.9, 1.9), s0: R(0.5, 0.8), s1: R(1.3, 2.0),
            vx: Math.cos(a) * R(0.2, 0.8), vy: R(0.7, 1.6), vz: Math.sin(a) * R(0.2, 0.8), grav: 0.3, drag: 1.2 };
          break;
        case 'ember':
          o = { color0: 0xffa050, color1: 0xff3a14, life: R(0.8, 1.8), s0: R(0.08, 0.16), s1: 0.02,
            vx: Math.cos(a) * R(0.2, 0.9), vy: R(0.8, 2.2), vz: Math.sin(a) * R(0.2, 0.9), grav: 0.4, drag: 0.5 };
          break;
        case 'chunk':
          o = { color0: 0x6a5a4a, color1: 0x3a2f28, life: R(0.6, 1.2), s0: R(0.16, 0.4), s1: 0.1,
            vx: Math.cos(a) * R(1.5, 5), vy: R(2, 7), vz: Math.sin(a) * R(1.5, 5), grav: -13, drag: 0.4 };
          break;
        case 'jade':
          o = { color0: 0x9fd8c8, color1: 0x4a8a7a, life: R(0.5, 1.1), s0: R(0.08, 0.14), s1: 0.02,
            vx: Math.cos(a) * R(0.4, 1.4), vy: R(0.5, 1.8), vz: Math.sin(a) * R(0.4, 1.4), grav: -0.5, drag: 1.0 };
          break;
        case 'heal':
          o = { color0: 0xa8f0b0, color1: 0x3a9a5a, life: R(0.6, 1.2), s0: R(0.06, 0.12), s1: 0.02,
            vx: Math.cos(a) * R(0.2, 0.8), vy: R(1.0, 2.2), vz: Math.sin(a) * R(0.2, 0.8), grav: 0.5, drag: 0.8 };
          break;
        case 'fire':
          o = { color0: 0xffcf7a, color1: 0xd02a10, life: R(0.3, 0.7), s0: R(0.22, 0.4), s1: 0.08,
            vx: Math.cos(a) * R(0.4, 1.6), vy: R(0.2, 1.2), vz: Math.sin(a) * R(0.4, 1.6), grav: 1.2, drag: 1.0 };
          break;
        default:
          o = { color0: 0xffffff, color1: 0xaaaaaa, life: 0.5, s0: 0.2, s1: 0.1, grav: -2, drag: 1 };
      }
      o.x = pos.x + (Math.random() - 0.5) * (opts.spread || 0.4);
      o.y = pos.y + (Math.random() - 0.5) * (opts.spread || 0.4) + (opts.up || 0);
      o.z = pos.z + (Math.random() - 0.5) * (opts.spread || 0.4);
      if (kind === 'chunk' || kind === 'dust' || kind === 'smoke') this.smoke.spawn(o);
      else this.fx.spawn(o);
    }
  }

  // Chorro continuo (aliento ígneo): partículas con velocidad dirigida.
  spawnFireStream(origin, dir, speed = 9) {
    for (let k = 0; k < 2; k++) {
      const spread = 0.22;
      this.fx.spawn({
        x: origin.x, y: origin.y, z: origin.z,
        vx: dir.x * speed + (Math.random() - 0.5) * spread * speed,
        vy: dir.y * speed + (Math.random() - 0.5) * spread * speed + 0.6,
        vz: dir.z * speed + (Math.random() - 0.5) * spread * speed,
        color0: 0xffd9a0, color1: 0xc42a0a, life: 0.55 + Math.random() * 0.35,
        s0: 0.3, s1: 0.1, grav: 0.8, drag: 0.9,
      });
    }
  }

  spawnShockwave(pos, opts = {}) {
    const sw = this.shockwaves.find(s => !s.active);
    if (!sw) return;
    sw.active = true;
    sw.t = 0;
    sw.dur = opts.dur || 0.8;
    sw.maxR = opts.maxR || 9;
    sw.mesh.visible = true;
    sw.mesh.position.set(pos.x, pos.y, pos.z);
    sw.mesh.material.color.set(opts.color != null ? opts.color : 0xffa96a);
    sw.mesh.scale.setScalar(0.6);
  }

  spawnScorch(pos) {
    const m = this.scorches[this.scorchIdx];
    this.scorchIdx = (this.scorchIdx + 1) % this.scorches.length;
    m.visible = true;
    m.material.opacity = 0.65;
    m.position.set(pos.x, this.heightAt(pos.x, pos.z) + 0.04, pos.z);
    m.rotation.y = Math.random() * Math.PI;
    m.scale.setScalar(0.7 + Math.random() * 0.6);
  }

  // --- huellas de Éter ---------------------------------------------------------
  spawnTracks(n, from, to) {
    this.clearTracks();
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const wob = Math.sin(t * Math.PI * 2.2) * 14;
      const dx = to.z - from.z, dz = from.x - to.x; // perpendicular
      const len = Math.hypot(dx, dz) || 1;
      const x = from.x + (to.x - from.x) * t + (dx / len) * wob + (Math.random() - 0.5) * 6;
      const z = from.z + (to.z - from.z) * t + (dz / len) * wob + (Math.random() - 0.5) * 6;
      const y = this.heightAt(x, z);
      const decal = PM.createTrackDecal(this.footprintTex);
      decal.material = decal.material.clone();
      decal.position.set(x, y + 0.06, z);
      decal.rotation.y = Math.atan2(to.x - from.x, to.z - from.z) + (Math.random() - 0.5) * 1.2;
      decal.renderOrder = 2;
      this.scene.add(decal);
      this.tracks.push({
        pos: new THREE.Vector3(x, y, z), decal, inspected: false,
        index: this.tracks.length, fadeT: 1,
      });
    }
  }

  clearTracks() {
    for (const t of this.tracks) this.scene.remove(t.decal);
    this.tracks.length = 0;
    this.tracksInspected = 0;
  }

  nearestActiveTrack(pos, maxDist = 2.6) {
    let best = null, bd = maxDist * maxDist;
    for (const t of this.tracks) {
      if (t.inspected) continue;
      const d = (t.pos.x - pos.x) ** 2 + (t.pos.z - pos.z) ** 2;
      if (d < bd) { bd = d; best = t; }
    }
    return best;
  }

  inspectTrack(track) {
    track.inspected = true;
    this.tracksInspected++;
    this.spawnBurst('jade', track.pos.clone().setY(track.pos.y + 0.6), { count: 16 });
  }

  // Río de luces guía hacia el objetivo.
  guideTo(to, dur = 7) {
    this.guide.active = true;
    this.guide.to.copy(to);
    this.guide.t = 0;
    this.guide.dur = dur;
  }

  // --- trampa de choque ---------------------------------------------------------
  placeTrap(pos) {
    this.removeTrap();
    const mesh = PM.createTrapMesh();
    mesh.position.set(pos.x, this.heightAt(pos.x, pos.z), pos.z);
    this.scene.add(mesh);
    this.trap = { mesh, pos: mesh.position.clone(), armed: true, triggered: false, t: 0 };
    return this.trap;
  }

  triggerTrap() {
    if (!this.trap || !this.trap.armed) return;
    this.trap.armed = false;
    this.trap.triggered = true;
    this.spawnBurst('jade', this.trap.pos.clone().setY(this.trap.pos.y + 0.4), { count: 26 });
    this.spawnShockwave(this.trap.pos.clone().setY(this.trap.pos.y + 0.3), { color: 0x9fd8c8, maxR: 4, dur: 0.6 });
  }

  removeTrap() {
    if (this.trap) {
      this.scene.remove(this.trap.mesh);
      this.trap = null;
    }
  }

  // --- bucle --------------------------------------------------------------------
  update(dt, ctx = {}) {
    this.time += dt;
    const t = this.time;

    this.fx.update(dt);
    this.smoke.update(dt);

    // Ondas de choque.
    for (const sw of this.shockwaves) {
      if (!sw.active) continue;
      sw.t += dt;
      const k = sw.t / sw.dur;
      if (k >= 1) { sw.active = false; sw.mesh.visible = false; continue; }
      sw.mesh.scale.setScalar(0.6 + k * sw.maxR);
      sw.mesh.material.opacity = 0.85 * (1 - k);
    }

    // Huellas: pulso de los decals + vuelo de las luciérnagas.
    for (let i = 0; i < this.tracks.length; i++) {
      const tr = this.tracks[i];
      if (tr.inspected && tr.fadeT > 0) {
        tr.fadeT -= dt * 1.6;
        if (tr.fadeT <= 0) { this.scene.remove(tr.decal); continue; }
        tr.decal.material.opacity = tr.fadeT;
      } else if (!tr.inspected) {
        tr.decal.material.opacity = 0.75 + 0.25 * Math.sin(t * 3.2 + i * 1.7);
      }
    }
    const fp = this.flyPos;
    for (let i = 0; i < this.flyCount; i++) {
      const ti = (i / this.FLIES_PER_TRACK) | 0;
      const k = i % this.FLIES_PER_TRACK;
      const tr = this.tracks[ti];
      if (!tr || tr.inspected || tr.fadeT <= 0) { fp[i * 3 + 1] = -999; continue; }
      const a = t * (1.4 + k * 0.22) + k * 2.4 + ti;
      const rr = 0.5 + 0.3 * Math.sin(t * 0.7 + k);
      fp[i * 3] = tr.pos.x + Math.cos(a) * rr;
      fp[i * 3 + 1] = tr.pos.y + 0.7 + 0.35 * Math.sin(t * 2.1 + k * 1.3 + ti);
      fp[i * 3 + 2] = tr.pos.z + Math.sin(a * 0.8) * rr;
    }
    this.flies.geometry.attributes.position.needsUpdate = true;

    // Río de luces guía.
    if (this.guide.active) {
      this.guide.t += dt;
      if (this.guide.t > this.guide.dur || !ctx.playerPos) {
        if (this.guide.t > this.guide.dur) this.guide.active = false;
      } else {
        const from = ctx.playerPos;
        if (Math.random() < 0.7) {
          const dir = new THREE.Vector3().subVectors(this.guide.to, from).normalize();
          this.fx.spawn({
            x: from.x + (Math.random() - 0.5) * 1.2,
            y: from.y + 1.3 + Math.random() * 0.6,
            z: from.z + (Math.random() - 0.5) * 1.2,
            vx: dir.x * 3.2 + (Math.random() - 0.5), vy: 0.8 + Math.random() * 0.7, vz: dir.z * 3.2 + (Math.random() - 0.5),
            color0: 0x9fd8c8, color1: 0xd8fff2, life: 1.8, s0: 0.12, s1: 0.04, grav: 0.1, drag: 0.2,
          });
        }
      }
    }

    // Viento de la hierba.
    this.grassTime.value = t;

    // Hoguera y faro: parpadeo.
    if (this.campFireLight) {
      this.campFireLight.intensity = 1.7 + Math.sin(t * 13.7) * 0.25 + Math.sin(t * 7.3) * 0.15;
      this.camp.flame.scale.set(1 + Math.sin(t * 15.1) * 0.12, 1 + Math.sin(t * 11.3) * 0.2, 1 + Math.cos(t * 13.9) * 0.12);
    }
    if (this.beaconLight) {
      this.beaconLight.intensity = 2.2 + Math.sin(t * 3.3) * 0.5 + Math.sin(t * 9.1) * 0.2;
      this.beacon.emberCore.scale.setScalar(1 + Math.sin(t * 2.7) * 0.15);
    }

    // Brasas ambientales cerca del faro, la hoguera y el campo.
    if (Math.random() < dt * 6) {
      const src = Math.random();
      let p;
      if (src < 0.4) p = BEACON_POS.clone().add(new THREE.Vector3((Math.random() - 0.5) * 3, 7.6, (Math.random() - 0.5) * 3));
      else if (src < 0.75) p = this.campFireLight.position.clone().add(new THREE.Vector3((Math.random() - 0.5), 0.2, (Math.random() - 0.5)));
      else {
        const pp = ctx.playerPos || new THREE.Vector3();
        p = pp.clone().add(new THREE.Vector3((Math.random() - 0.5) * 24, 0.5 + Math.random() * 3, (Math.random() - 0.5) * 24));
        p.y = this.heightAt(p.x, p.z) + p.y - 0.5;
      }
      this.fx.spawn({
        x: p.x, y: p.y, z: p.z, vx: (Math.random() - 0.5) * 0.4, vy: 0.6 + Math.random() * 1.2, vz: (Math.random() - 0.5) * 0.4,
        color0: 0xff9a4a, color1: 0xd83a0a, life: 2.4, s0: 0.09, s1: 0.02, grav: 0.15, drag: 0.2,
      });
    }

    // Escorchados se desvanecen lentamente.
    for (const s of this.scorches) {
      if (s.visible && s.material.opacity > 0) {
        s.material.opacity -= dt * 0.012;
        if (s.material.opacity <= 0) s.visible = false;
      }
    }
  }

  setQuality(q) {
    this.quality = q;
    for (const t of this.trees) t.castShadow = q !== 'low';
  }
}
