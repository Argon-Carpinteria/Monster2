// ============================================================================
// Caza del Éter: Umbral de Ceniza — engine.js
// Núcleo técnico: renderer WebGL con calidad escalable (dpr capado), cámara
// en 3ª persona sobre hombro derecho con suavizado/colisión/sacudida, y un
// sintetizador de efectos de sonido con WebAudio (sin assets externos).
// ============================================================================

import * as THREE from 'three';

const QUALITY = {
  low:    { dpr: 1.0, shadow: 0,    shadowSize: 0 },
  medium: { dpr: 1.5, shadow: 1,    shadowSize: 1024 },
  high:   { dpr: 2.0, shadow: 1,    shadowSize: 2048 },
};

// ---------------------------------------------------------------------------
// SFX: sintetizador mínimo con osciladores y ruido blanco filtrado.
// ---------------------------------------------------------------------------
export class Sfx {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.enabled = true;
    this._noiseBuf = null;
  }

  unlock() {
    // Safari/iPadOS exige un gesto de usuario para crear el AudioContext.
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  _noise() {
    if (!this._noiseBuf) {
      const len = this.ctx.sampleRate * 1.2;
      this._noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this._noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuf;
    src.loop = true;
    return src;
  }

  _env(t0, attack, decay, peak) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(peak, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + decay);
    return g;
  }

  _tone(type, f0, f1, t0, dur, peak, out) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + dur);
    const g = this._env(t0, 0.008, dur, peak);
    o.connect(g).connect(out);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }

  _noiseBurst(t0, dur, peak, filterType, f0, f1, out) {
    const n = this._noise();
    const flt = this.ctx.createBiquadFilter();
    flt.type = filterType;
    flt.frequency.setValueAtTime(f0, t0);
    flt.frequency.exponentialRampToValueAtTime(Math.max(10, f1), t0 + dur);
    const g = this._env(t0, 0.005, dur, peak);
    n.connect(flt).connect(g).connect(out);
    n.start(t0);
    n.stop(t0 + dur + 0.05);
  }

  play(name) {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime + 0.01;
    const M = this.master;
    switch (name) {
      case 'ui':       this._tone('sine', 660, 660, t, 0.09, 0.18, M); break;
      case 'track':    this._tone('sine', 520, 780, t, 0.22, 0.16, M); this._tone('sine', 780, 1040, t + 0.09, 0.2, 0.12, M); break;
      case 'swing':    this._noiseBurst(t, 0.14, 0.16, 'bandpass', 2400, 700, M); break;
      case 'swingHeavy': this._noiseBurst(t, 0.24, 0.24, 'bandpass', 1600, 320, M); this._tone('sine', 120, 70, t, 0.2, 0.2, M); break;
      case 'hit':      this._noiseBurst(t, 0.1, 0.3, 'lowpass', 1400, 300, M); this._tone('sine', 180, 60, t, 0.12, 0.35, M); break;
      case 'hitHeavy': this._noiseBurst(t, 0.16, 0.4, 'lowpass', 1000, 160, M); this._tone('sine', 130, 42, t, 0.2, 0.5, M); break;
      case 'clang':    this._tone('square', 1180, 900, t, 0.09, 0.1, M); this._tone('square', 1795, 1400, t, 0.07, 0.07, M); this._noiseBurst(t, 0.05, 0.16, 'highpass', 3400, 5200, M); break;
      case 'guard':    this._noiseBurst(t, 0.09, 0.22, 'bandpass', 900, 350, M); this._tone('triangle', 300, 160, t, 0.1, 0.2, M); break;
      case 'dodge':    this._noiseBurst(t, 0.16, 0.1, 'bandpass', 1000, 2600, M); break;
      case 'roar':     this._tone('sawtooth', 84, 38, t, 1.25, 0.55, M); this._tone('sawtooth', 63, 30, t + 0.03, 1.15, 0.4, M); this._noiseBurst(t, 1.2, 0.28, 'lowpass', 900, 240, M); break;
      case 'break':    this._noiseBurst(t, 0.32, 0.5, 'lowpass', 2600, 240, M); this._tone('sine', 220, 60, t, 0.28, 0.4, M); this._tone('square', 90, 40, t + 0.02, 0.2, 0.2, M); break;
      case 'shock':    this._tone('sine', 70, 30, t, 0.5, 0.65, M); this._noiseBurst(t, 0.4, 0.3, 'lowpass', 500, 120, M); break;
      case 'fire':     this._noiseBurst(t, 0.5, 0.16, 'bandpass', 700, 2400, M); break;
      case 'gulp':     this._tone('sine', 300, 130, t, 0.14, 0.2, M); this._tone('sine', 260, 110, t + 0.14, 0.14, 0.2, M); break;
      case 'scrape':   this._noiseBurst(t, 0.22, 0.13, 'bandpass', 1800, 3600, M); break;
      case 'chime':    this._tone('sine', 523, 523, t, 0.3, 0.16, M); this._tone('sine', 659, 659, t + 0.1, 0.3, 0.14, M); this._tone('sine', 784, 784, t + 0.2, 0.4, 0.12, M); break;
      case 'forge':    this._tone('square', 180, 120, t, 0.1, 0.14, M); this._noiseBurst(t, 0.14, 0.2, 'highpass', 2600, 6000, M); this._tone('sine', 523, 784, t + 0.16, 0.34, 0.14, M); break;
      case 'capture':  this._tone('sine', 392, 392, t, 0.24, 0.16, M); this._tone('sine', 523, 523, t + 0.12, 0.24, 0.16, M); this._tone('sine', 659, 659, t + 0.24, 0.5, 0.16, M); break;
      case 'fail':     this._tone('sine', 330, 165, t, 0.5, 0.22, M); this._tone('sine', 220, 110, t + 0.28, 0.6, 0.2, M); break;
      case 'stagger':  this._tone('sawtooth', 200, 90, t, 0.3, 0.2, M); break;
      default: break;
    }
  }
}

// ---------------------------------------------------------------------------
// ChaseCamera: cámara en 3ª persona, hombro derecho, con suavizado
// exponencial, colisión contra terreno/obstáculos y sacudida por trauma.
// ---------------------------------------------------------------------------
export class ChaseCamera {
  constructor(camera, opts = {}) {
    this.camera = camera;
    this.getHeight = opts.getHeight || (() => 0);
    this.getColliders = opts.getColliders || (() => []);

    this.yaw = 0;                 // mirando hacia +Z (el norte del valle)
    this.pitch = 0.42;
    this.dist = 5.6;
    this.baseDist = 5.6;
    this.minDist = 3.2;
    this.maxDist = 7.6;
    this.shoulder = 0.62;          // desplazamiento a la derecha del hombro
    this.headHeight = 1.62;
    this.sensitivity = 1.0;
    this.shakeEnabled = true;

    this.trauma = 0;
    this._t = 0;
    this._pos = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this._forward = new THREE.Vector3(0, 0, -1);
    this._right = new THREE.Vector3(1, 0, 0);
    this._init = false;
  }

  rotate(dx, dy) {
    const s = 0.0023 * this.sensitivity;
    this.yaw += dx * s;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * s * 0.8, 0.10, 1.18);
  }

  zoom(delta) {
    this.dist = THREE.MathUtils.clamp(this.dist + delta, this.minDist, this.maxDist);
  }

  addTrauma(x) {
    if (!this.shakeEnabled) return;
    this.trauma = Math.min(1, this.trauma + x);
  }

  headingRad() {
    return this.yaw;
  }

  // Vector unitario "adelante" proyectado en el plano XZ.
  forwardVec(out) {
    return out.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  rightVec(out) {
    return out.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
  }

  update(dt, targetPos, opts = {}) {
    this._t += dt;
    const cam = this.camera;

    // Bloqueo de objetivo (Q): la cámara encuadra al monstruo.
    if (opts.lockPos) {
      const want = Math.atan2(opts.lockPos.x - targetPos.x, opts.lockPos.z - targetPos.z);
      let d = want - this.yaw;
      d = THREE.MathUtils.euclideanModulo(d + Math.PI, Math.PI * 2) - Math.PI;
      this.yaw += d * Math.min(1, dt * 6.5);
      this.pitch = THREE.MathUtils.damp(this.pitch, 0.38, 4, dt);
    }

    const zoomK = opts.zoomK || 1;
    const dist = THREE.MathUtils.clamp(this.dist * zoomK, this.minDist, this.maxDist);

    this.forwardVec(this._forward);
    this.rightVec(this._right);

    // Pivote: cabeza del jugador + desplazamiento de hombro.
    const px = targetPos.x, py = targetPos.y + this.headHeight, pz = targetPos.z;
    const sx = opts.lockPos ? px : px + this._right.x * this.shoulder;
    const sz = opts.lockPos ? pz : pz + this._right.z * this.shoulder;

    // Posición deseada detrás del pivote.
    const horiz = Math.cos(this.pitch) * dist;
    let dx = sx - this._forward.x * horiz;
    let dy = py + Math.sin(this.pitch) * dist;
    let dz = sz - this._forward.z * horiz;

    // --- colisión: muestreo del rayo pivote→deseada contra suelo y obstáculos.
    let t = 1.0;
    const steps = 10;
    const colliders = this.getColliders();
    for (let i = 1; i <= steps; i++) {
      const f = i / steps;
      const cx = px + (dx - px) * f;
      const cz = pz + (dz - pz) * f;
      const cy = py + (dy - py) * f;
      let blocked = false;
      // Suelo con margen.
      if (cy < this.getHeight(cx, cz) + 0.35) blocked = true;
      // Obstáculos cilíndricos (árboles, rocas, ruinas).
      for (let c = 0; c < colliders.length; c++) {
        const ob = colliders[c];
        const ddx = cx - ob.x, ddz = cz - ob.z;
        if (ddx * ddx + ddz * ddz < (ob.r + 0.35) * (ob.r + 0.35) && cy < ob.top) { blocked = true; break; }
      }
      if (blocked) { t = (i - 1) / steps; break; }
    }
    if (t < 1.0) {
      const nd = Math.max(this.minDist * 0.85, horiz * t);
      dx = sx - this._forward.x * nd;
      dz = sz - this._forward.z * nd;
      dy = py + Math.sin(this.pitch) * dist * Math.max(t, 0.55);
      const minY = this.getHeight(dx, dz) + 0.35;
      if (dy < minY) dy = minY;
    }

    // Suavizado exponencial (sin salto en el primer frame).
    const lerpK = this._init ? Math.min(1, dt * 11) : 1;
    this._init = true;
    this._pos.lerp(new THREE.Vector3(dx, dy, dz), lerpK);
    this._look.lerp(new THREE.Vector3(sx, py + 0.15, sz), Math.min(1, dt * 16));

    // --- sacudida por trauma (ruido senoidal de varias frecuencias) ---
    const tr = this.trauma * this.trauma;
    const tt = this._t;
    const sh = this.shakeEnabled ? 0.42 * tr : 0;
    const ox = Math.sin(tt * 37.7) * sh + Math.sin(tt * 23.3) * sh * 0.6;
    const oy = Math.sin(tt * 41.1 + 1.7) * sh + Math.sin(tt * 19.7) * sh * 0.6;
    const oz = Math.sin(tt * 29.3 + 3.9) * sh;

    cam.position.set(this._pos.x + ox, this._pos.y + oy, this._pos.z + oz);
    cam.lookAt(this._look);
    if (this.shakeEnabled) cam.rotation.z += Math.sin(tt * 47.0 + 0.5) * 0.045 * tr;

    this.trauma = Math.max(0, this.trauma - dt * 1.45);
  }
}

// ---------------------------------------------------------------------------
// Engine: renderer, escena, cámara, luces y control de calidad.
// ---------------------------------------------------------------------------
export class Engine {
  constructor(canvas, quality = 'high') {
    this.canvas = canvas;
    this.quality = quality;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.02;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.1, 420);
    this.clock = new THREE.Clock();
    this.elapsed = 0;

    // Luces: sol cálido de atardecer + hemisférica de bruma.
    this.hemi = new THREE.HemisphereLight(0xb08a68, 0x4a3a30, 0.85);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffd9ae, 2.5);
    this.sun.position.set(28, 42, 18);
    this.sun.target.position.set(0, 0, 0);
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this._resize = () => this.resize();
    window.addEventListener('resize', this._resize);
    window.addEventListener('orientationchange', this._resize);

    this.setQuality(quality);
    this.resize();
  }

  setQuality(q) {
    this.quality = q;
    const conf = QUALITY[q] || QUALITY.high;
    const dpr = Math.min(window.devicePixelRatio || 1, conf.dpr);
    this.renderer.setPixelRatio(dpr);
    this.renderer.shadowMap.enabled = conf.shadow > 0;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.sun.castShadow = conf.shadow > 0;
    if (conf.shadow > 0) {
      this.sun.shadow.mapSize.set(conf.shadowSize, conf.shadowSize);
      const sc = this.sun.shadow.camera;
      sc.left = -26; sc.right = 26; sc.top = 26; sc.bottom = -26;
      sc.near = 4; sc.far = 110;
      sc.updateProjectionMatrix();
      this.sun.shadow.bias = -0.0004;
      this.sun.shadow.normalBias = 0.35;
      // Forzar recreación del mapa si cambia el tamaño.
      if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
    }
    this.resize();
  }

  // El sol sigue al jugador para mantener un mapa de sombras compacto.
  trackShadows(targetPos) {
    this.sun.position.set(targetPos.x + 28, targetPos.y + 44, targetPos.z + 20);
    this.sun.target.position.copy(targetPos);
    this.sun.target.updateMatrixWorld();
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  frameDelta() {
    let dt = this.clock.getDelta();
    if (!(dt > 0)) dt = 0.016;
    dt = Math.min(dt, 0.05);      // clamp anti-pico (pestaña en segundo plano)
    this.elapsed += dt;
    return dt;
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    window.removeEventListener('resize', this._resize);
    window.removeEventListener('orientationchange', this._resize);
    this.renderer.dispose();
  }
}
