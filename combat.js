// ============================================================================
// Caza del Éter: Umbral de Ceniza — combat.js
// El Rastreador del Gremio: movimiento, esquiva con i-frames, guardia,
// combos ligeros y golpe pesado con compromiso, stamina, filo (afilado),
// pociones, trampas, hitstop y estela de corte (ribbon).
// ============================================================================

import * as THREE from 'three';
import * as PM from './proceduralModels.js';
import { CAMP_POS } from './world.js';
import { WEAPON_TIERS, ARMOR_TIERS, ITEMS } from './storage.js';

function ITEMS_NAME(id) {
  return ITEMS[id] ? ITEMS[id].name : id;
}

export const SHARP_TIERS = [
  { name: 'Rojo', min: 0.00, mult: 0.60, color: '#e5484d' },
  { name: 'Naranja', min: 0.22, mult: 0.85, color: '#e08a3c' },
  { name: 'Amarillo', min: 0.42, mult: 1.00, color: '#e6c454' },
  { name: 'Verde', min: 0.60, mult: 1.12, color: '#6ac56a' },
  { name: 'Azul', min: 0.76, mult: 1.22, color: '#5a9de0' },
  { name: 'Blanco', min: 0.90, mult: 1.32, color: '#e8f0f8' },
];

const LIGHT = [
  { dur: 0.52, windup: 0.15, activeLen: 0.13, dmg: 16, lunge: 1.8 },
  { dur: 0.56, windup: 0.17, activeLen: 0.13, dmg: 18, lunge: 1.8 },
  { dur: 0.64, windup: 0.20, activeLen: 0.14, dmg: 23, lunge: 2.2 },
];
const HEAVY = { dur: 1.3, windup: 0.52, activeLen: 0.16, dmg: 46, lunge: 2.6 };

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();

function dampR(obj, prop, target, lam, dt) {
  obj.rotation[prop] = THREE.MathUtils.damp(obj.rotation[prop], target, lam, dt);
}

// ---------------------------------------------------------------------------
// Estela de corte: ribbon que se alimenta con la punta y base de la hoja.
// ---------------------------------------------------------------------------
export class Trail {
  constructor(scene) {
    this.N = 15;
    this.life = 0.18;
    this.samples = [];
    this.color = new THREE.Color(0x9fd8c8);
    const geo = new THREE.BufferGeometry();
    this.posArr = new Float32Array((this.N - 1) * 6 * 3);
    this.colArr = new Float32Array((this.N - 1) * 6 * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(this.posArr, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.colArr, 3));
    geo.setDrawRange(0, 0);
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, blending: THREE.AdditiveBlending,
      depthWrite: false, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    scene.add(this.mesh);
    this.geo = geo;
  }

  setColor(hex) {
    this.color.set(hex);
  }

  push(base, tip) {
    this.samples.unshift({ b: base.clone(), t: tip.clone(), age: 0 });
    if (this.samples.length > this.N) this.samples.pop();
  }

  update(dt) {
    for (const s of this.samples) s.age += dt;
    while (this.samples.length && this.samples[this.samples.length - 1].age > this.life) this.samples.pop();
    const n = this.samples.length;
    let vi = 0;
    for (let i = 0; i < n - 1; i++) {
      const a = this.samples[i], b = this.samples[i + 1];
      const fade = 1 - b.age / this.life;
      if (fade <= 0) continue;
      const c = this.color;
      const r = c.r * fade, g = c.g * fade, bl = c.b * fade;
      // Dos triángulos entre la muestra a y b.
      const verts = [
        a.b, a.t, b.t,
        a.b, b.t, b.b,
      ];
      for (const v of verts) {
        this.posArr[vi] = v.x; this.posArr[vi + 1] = v.y; this.posArr[vi + 2] = v.z;
        this.colArr[vi] = r; this.colArr[vi + 1] = g; this.colArr[vi + 2] = bl;
        vi += 3;
      }
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
    this.geo.setDrawRange(0, vi / 3);
  }
}

// ---------------------------------------------------------------------------
// Player
// ---------------------------------------------------------------------------
export class Player {
  constructor({ world, ui, sfx, storage }) {
    this.world = world;
    this.ui = ui;
    this.sfx = sfx;
    this.storage = storage;

    const profile = storage.profile;
    this.weaponLevel = profile.weaponLevel;
    this.armorLevel = profile.armorLevel;

    // Modelo articulado + arma.
    this.hunter = PM.createHunter(this.armorLevel);
    world.scene.add(this.hunter.root);
    this.sword = PM.createGreatSword(this.weaponLevel);
    this.#sheathe();

    this.pos = new THREE.Vector3(CAMP_POS.x, 0, CAMP_POS.z + 3);
    this.vel = new THREE.Vector3();
    this.yaw = 0;
    this.animT = 0;
    this.walkPhase = 0;

    this.maxHp = 100;
    this.hp = 100;
    this.maxStam = 100;
    this.stamina = 100;
    this.stamDelay = 0;
    this.stamExhausted = false;
    this.sharpness = 1;
    this.potions = 5;
    this.traps = 1;
    this.faints = 0;
    this.maxFaints = 3;

    this.action = null;         // {type, t, dur, ...}
    this.drawn = false;
    this.guarding = false;
    this.sheathT = 0;
    this.swingHit = false;
    this.comboIdx = 0;
    this.comboQueued = false;
    this.regenBuff = null;
    this.burnT = 0;
    this.invulnT = 0;
    this.knockT = 0;
    this.fainted = false;
    this.fxQueue = [];          // {type:'hitstop'|'trauma'|'shake', ...} → main
    this.trail = new Trail(world.scene);
    this.trail.setColor(this.sword.trailColor);
    this.locked = false;
  }

  // --- arma desenfundada / enfundada ---------------------------------------
  #draw() {
    this.sword.group.parent.remove(this.sword.group);
    this.hunter.parts.handMount.add(this.sword.group);
    this.sword.group.position.set(0, 0, 0);
    this.sword.group.rotation.set(0, 0, 0);
    this.drawn = true;
    this.sheathT = 0;
  }

  #sheathe() {
    if (this.sword.group.parent) this.sword.group.parent.remove(this.sword.group);
    this.hunter.parts.backMount.add(this.sword.group);
    this.sword.group.position.set(0, 0, 0);
    this.sword.group.rotation.set(0, 0, 0);
    this.drawn = false;
  }

  get sharpTierIdx() {
    let idx = 0;
    for (let i = 0; i < SHARP_TIERS.length; i++) {
      if (this.sharpness >= SHARP_TIERS[i].min) idx = i;
    }
    return idx;
  }

  get sharpTier() { return SHARP_TIERS[this.sharpTierIdx]; }

  get attackZoomK() {
    if (this.action && this.action.type === 'attack' && this.action.kind === 'heavy') {
      const k = this.action.t / this.action.dur;
      if (k < HEAVY.windup / HEAVY.dur) return 0.86;
    }
    return 1;
  }

  get isDodging() {
    return this.action && this.action.type === 'dodge';
  }

  // ¿Estamos dentro de los i-frames de la esquiva?
  get invincible() {
    if (this.invulnT > 0) return true;
    if (this.action && this.action.type === 'dodge') {
      const t = this.action.t;
      return t > 0.04 && t < 0.34;
    }
    return false;
  }

  // --- progreso de acciones --------------------------------------------------
  #startAction(a) {
    this.action = a;
    a.t = 0;
    if (a.type === 'attack') this.swingHit = false;
  }

  tryLight() {
    if (this.fainted) return;
    if (!this.drawn) {
      this.#startAction({ type: 'draw', dur: 0.24 });
      this.sfx.play('swing');
      return;
    }
    if (!this.action) {
      this.comboIdx = 0;
      this.#startAttack('light', 0);
      return;
    }
    // Encadenar combo durante la recuperación.
    if (this.action.type === 'attack' && this.action.t > this.action.activeEnd) {
      this.comboQueued = true;
    }
  }

  tryHeavy() {
    if (this.fainted) return;
    if (!this.drawn) {
      this.#startAction({ type: 'draw', dur: 0.24 });
      return;
    }
    if (this.action) return;
    this.comboIdx = -1;
    this.#startAttack('heavy', 0);
  }

  #startAttack(kind, combo) {
    const def = kind === 'heavy' ? HEAVY : LIGHT[combo % LIGHT.length];
    const activeStart = def.windup;
    const activeEnd = def.windup + def.activeLen;
    this.#startAction({
      type: 'attack', kind, combo, t: 0, dur: def.dur,
      windup: def.windup, activeStart, activeEnd, def,
    });
    this.sfx.play(kind === 'heavy' ? 'swingHeavy' : 'swing');
  }

  tryDodge(moveDir) {
    if (this.fainted || this.stamExhausted) return;
    if (this.action) {
      // Cancelar la recuperación de un ataque.
      if (this.action.type === 'attack' && this.action.t < this.action.activeEnd) return;
      if (this.action.type !== 'attack') return;
    }
    if (this.stamina < 22) return;
    this.stamina -= 24;
    this.stamDelay = 0.7;
    const dir = moveDir.lengthSq() > 0.01 ? moveDir.clone().normalize()
      : new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    this.vel.copy(dir).multiplyScalar(8.6);
    this.yaw = Math.atan2(dir.x, dir.z);
    this.#startAction({ type: 'dodge', dur: 0.46, dir });
    this.sfx.play('dodge');
    this.comboQueued = false;
  }

  tryHeal() {
    if (this.fainted || this.action || this.potions <= 0 || this.hp >= this.maxHp) return;
    this.#startAction({ type: 'heal', dur: 1.15 });
    this.sfx.play('gulp');
  }

  trySharpen() {
    if (this.fainted || this.action || this.sharpness >= 1) return;
    if (!this.drawn) this.#draw();
    this.#startAction({ type: 'sharpen', dur: 1.75, sparkT: 0 });
  }

  startCarve(cb) {
    if (this.fainted || this.action) return false;
    this.#startAction({ type: 'carve', dur: 1.25, cb });
    return true;
  }

  startTrapPlace(cb) {
    if (this.fainted || this.action) return false;
    this.#startAction({ type: 'trap', dur: 0.9, cb });
    return true;
  }

  startTrackInspect(cb) {
    if (this.fainted || this.action) return false;
    this.#startAction({ type: 'track', dur: 1.0, cb });
    return true;
  }

  // --- bucle -------------------------------------------------------------------
  update(dt, input, monster) {
    this.animT += dt;
    this.invulnT = Math.max(0, this.invulnT - dt);
    this.knockT = Math.max(0, this.knockT - dt);

    // Quemadura del aliento ígneo.
    if (this.burnT > 0) {
      this.burnT -= dt;
      this.hp = Math.max(0, this.hp - 3.2 * dt);
      if (Math.random() < dt * 8) this.world.spawnBurst('fire', this.pos.clone().setY(this.pos.y + 1.4), { count: 1 });
      if (this.hp <= 0 && !this.fainted) this.#faint();
    }
    // Curación progresiva de la poción.
    if (this.regenBuff) {
      this.hp = Math.min(this.maxHp, this.hp + this.regenBuff.rate * dt);
      this.regenBuff.t -= dt;
      if (Math.random() < dt * 6) this.world.spawnBurst('heal', this.pos.clone().setY(this.pos.y + 1.3), { count: 1 });
      if (this.regenBuff.t <= 0) this.regenBuff = null;
    }

    if (this.fainted) {
      this.#animate(dt, monster);
      this.#applyRoot(dt);
      return;
    }

    // Guardia (mantener E / botón): requiere arma en mano.
    this.guarding = !this.action && input.guard && this.drawn;
    if (input.guard && !this.drawn && !this.action) {
      this.#startAction({ type: 'draw', dur: 0.22 });
    }

    // --- movimiento -----------------------------------------------------------
    const moving = input.moveWorld.lengthSq() > 0.001;
    const heavyAction = this.action && ['attack', 'sharpen', 'carve', 'trap', 'track', 'draw', 'guardbreak'].includes(this.action.type);
    const sprint = input.sprint && moving && !heavyAction && !this.guarding && !this.stamExhausted && this.stamina > 0;

    if (sprint) {
      this.stamina -= 13 * dt;
      this.stamDelay = 0.7;
      if (this.stamina <= 0) { this.stamina = 0; this.stamExhausted = true; }
    } else {
      this.stamDelay = Math.max(0, this.stamDelay - dt);
      if (this.stamDelay <= 0 && !this.guarding) {
        this.stamina = Math.min(this.maxStam, this.stamina + 26 * dt);
        if (this.stamExhausted && this.stamina > 22) this.stamExhausted = false;
      }
    }

    const slowK = this.guarding ? 0.42 : (this.action && this.action.type === 'heal' ? 0.4 : 1);
    const maxSpeed = (sprint ? 6.8 : 4.3) * slowK;
    if (this.knockT > 0 || this.action && this.action.type === 'dodge') {
      // La inercia de esquiva/retroceso decae sola.
      this.vel.multiplyScalar(Math.max(0, 1 - 3.2 * dt));
    } else if (!heavyAction && moving) {
      const tv = _v1.copy(input.moveWorld).normalize().multiplyScalar(maxSpeed);
      this.vel.x = THREE.MathUtils.damp(this.vel.x, tv.x, 8, dt);
      this.vel.z = THREE.MathUtils.damp(this.vel.z, tv.z, 8, dt);
    } else {
      this.vel.x = THREE.MathUtils.damp(this.vel.x, 0, 10, dt);
      this.vel.z = THREE.MathUtils.damp(this.vel.z, 0, 10, dt);
    }
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    this.world.resolveColliders(this.pos, 0.45);

    // --- orientación ------------------------------------------------------------
    let faceTarget = this.yaw;
    if (this.guarding || (this.action && this.action.type === 'attack')) {
      // Compromiso: no girar durante golpes ni guardia (salvo bloqueo).
    }
    if (input.lock && monster && !monster.dead && !monster.captured) {
      faceTarget = Math.atan2(monster.pos.x - this.pos.x, monster.pos.z - this.pos.z);
    } else if (moving && !heavyAction && !this.guarding) {
      faceTarget = Math.atan2(input.moveWorld.x, input.moveWorld.z);
    }
    let dyaw = THREE.MathUtils.euclideanModulo(faceTarget - this.yaw + Math.PI, Math.PI * 2) - Math.PI;
    this.yaw += dyaw * Math.min(1, dt * 12);

    // --- progreso de acciones -----------------------------------------------------
    if (this.action) {
      const a = this.action;
      a.t += dt;
      switch (a.type) {
        case 'draw':
          if (a.t >= a.dur) { this.#draw(); this.action = null; }
          break;
        case 'attack': {
          const def = a.def;
          // Impulso al iniciar la ventana activa.
          if (!a.lunged && a.t >= a.activeStart) {
            a.lunged = true;
            this.vel.x += Math.sin(this.yaw) * def.lunge;
            this.vel.z += Math.cos(this.yaw) * def.lunge;
          }
          if (a.t >= a.activeStart && a.t <= a.activeEnd && !this.swingHit && monster && !monster.dead) {
            this.#resolveAttackHit(monster);
          }
          if (a.t >= a.dur) {
            if (this.comboQueued && a.kind === 'light') {
              this.comboQueued = false;
              this.comboIdx = (this.comboIdx + 1) % LIGHT.length;
              this.#startAttack('light', this.comboIdx);
            } else {
              this.action = null;
            }
          }
          break;
        }
        case 'dodge':
          if (a.t >= a.dur) this.action = null;
          break;
        case 'heal':
          if (a.t >= a.dur) {
            this.potions--;
            this.regenBuff = { t: 2.2, rate: 22 };
            this.action = null;
          }
          break;
        case 'sharpen':
          a.sparkT = (a.sparkT || 0) + dt;
          if (a.sparkT > 0.3) {
            a.sparkT = 0;
            this.sfx.play('scrape');
            this.sword.tip.getWorldPosition(_v2);
            this.world.spawnBurst('spark', _v2, { count: 6, spread: 0.25 });
          }
          if (a.t >= a.dur) {
            this.sharpness = 1;
            this.ui.toast('Filo restaurado', 'info');
            this.action = null;
          }
          break;
        case 'carve': case 'trap': case 'track':
          if (a.t >= a.dur) {
            const cb = a.cb;
            this.action = null;
            if (cb) cb();
          }
          break;
        case 'guardbreak':
          if (a.t >= a.dur) this.action = null;
          break;
      }
    }

    // Enfundar tras un tiempo sin combate.
    if (this.drawn && !this.action && !this.guarding) {
      this.sheathT += dt;
      if (this.sheathT > 5) this.#sheathe();
    } else {
      this.sheathT = 0;
    }

    this.trail.update(dt);
    this.#animate(dt, monster, sprint);
    this.#applyRoot(dt);
  }

  // --- resolución del golpe --------------------------------------------------------
  #resolveAttackHit(monster) {
    const a = this.action;
    const facing = _v1.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const origin = new THREE.Vector3(this.pos.x, this.pos.y + 1.25, this.pos.z).addScaledVector(facing, 0.35);

    let best = null;
    let bestHard = null;
    for (const s of monster.getHitSpheresWorld()) {
      const dx = s.pos.x - origin.x, dy = (s.pos.y - origin.y) * 0.65, dz = s.pos.z - origin.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist > 3.2 + s.r) continue;
      const hl = Math.hypot(dx, dz);
      if (hl > 0.3) {
        const cos = (dx * facing.x + dz * facing.z) / hl;
        if (cos < Math.cos(1.0)) continue;
      }
      if (!best || dist < best.dist) best = { s, dist };
      // Las partes duras (cuerno) ganan si el arco las roza: tajo descendente.
      if (monster.isPartHard(s.name) && (!bestHard || dist < bestHard.dist)) bestHard = { s, dist };
    }
    if (bestHard && bestHard.dist <= best.dist + 0.55) best = bestHard;
    if (!best) return;
    this.swingHit = true;

    const sphere = best.s;
    const hard = monster.isPartHard(sphere.name);
    const tierIdx = this.sharpTierIdx;
    let dmg = a.def.dmg * this.sharpTier.mult * WEAPON_TIERS[this.weaponLevel - 1].mult;

    // Rebote en partes duras con filo bajo.
    if (hard && tierIdx <= 1) {
      dmg *= 0.15;
      this.sharpness = Math.max(0, this.sharpness - 0.025);
      this.ui.damageNumber(sphere.pos, 'Rebote', 'bounce');
      this.sfx.play('clang');
      this.world.spawnBurst('spark', sphere.pos, { count: 16 });
      this.fxQueue.push({ type: 'hitstop', t: 0.03 });
      this.fxQueue.push({ type: 'trauma', x: 0.12 });
      a.t = a.activeEnd; // el golpe rebota y pasa a recuperación
      return;
    }

    this.sharpness = Math.max(0, this.sharpness - (a.kind === 'heavy' ? 0.016 : 0.008));
    const ev = monster.takeDamage(sphere.name, dmg, { heavy: a.kind === 'heavy' });
    if (ev.dead) monster.die();

    this.ui.damageNumber(sphere.pos, String(Math.round(dmg)), a.kind === 'heavy' ? 'heavy' : 'hit');
    this.sfx.play(a.kind === 'heavy' ? 'hitHeavy' : 'hit');
    this.world.spawnBurst('spark', sphere.pos, { count: 10 });
    this.fxQueue.push({ type: 'hitstop', t: a.kind === 'heavy' ? 0.07 : 0.045 });
    this.fxQueue.push({ type: 'trauma', x: a.kind === 'heavy' ? 0.3 : 0.13 });

    if (ev.broke) {
      this.ui.toast(`¡Has roto ${monster.parts[ev.broke].label}!`, 'part');
      this.sfx.play('break');
      this.fxQueue.push({ type: 'hitstop', t: 0.14 });
      this.fxQueue.push({ type: 'trauma', x: 0.45 });
      const loot = monster.breakLoot(ev.broke);
      this.storage.addMaterials(loot);
      for (const l of loot) this.ui.toast(`+${l.qty} ${ITEMS_NAME(l.id)}`, 'loot');
    }
    if (ev.staggered) this.ui.toast('¡Aturdido! Es vulnerable', 'info');
  }

  // --- daño recibido ---------------------------------------------------------------
  takeHit(dmg, dir, opts = {}) {
    if (this.fainted) return 'down';
    if (this.invincible) {
      if (this.isDodging) {
        this.sfx.play('dodge');
        this.ui.damageNumber(this.pos.clone().setY(this.pos.y + 2.2), '¡Esquivado!', 'info');
      }
      return 'dodged';
    }

    let result = 'hit';
    if (this.guarding) {
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      const facingDot = -(dir.x * fx + dir.z * fz);
      if (facingDot > Math.cos(1.05)) {
        this.stamina -= 12 + dmg * 0.35;
        this.stamDelay = 0.7;
        if (this.stamina <= 0) {
          this.stamina = 0;
          this.stamExhausted = true;
          dmg *= 0.55;
          this.#startAction({ type: 'guardbreak', dur: 0.9 });
          this.ui.toast('¡Guardia rota!', 'warn');
        } else {
          dmg *= 0.25;
          result = 'blocked';
          this.sfx.play('guard');
          this.world.spawnBurst('spark',
            this.pos.clone().add(new THREE.Vector3(fx * 0.8, 1.2, fz * 0.8)), { count: 8 });
          this.fxQueue.push({ type: 'trauma', x: 0.15 });
        }
      }
    }

    dmg *= (1 - ARMOR_TIERS[this.armorLevel - 1].def);
    this.hp = Math.max(0, this.hp - dmg);
    this.ui.hitFlash();
    this.ui.damageNumber(this.pos.clone().setY(this.pos.y + 2.1), `-${Math.round(dmg)}`, 'player');
    this.sfx.play('hit');
    this.fxQueue.push({ type: 'trauma', x: opts.type === 'charge' ? 0.5 : 0.3 });
    if (opts.type === 'fire') this.burnT = Math.max(this.burnT, 2.2);
    // Interrumpe canalizaciones (la poción ya aplicada no se pierde).
    if (this.action && ['heal', 'sharpen', 'carve', 'track', 'trap'].includes(this.action.type)) {
      this.action = null;
    }
    this.vel.addScaledVector(dir, opts.type === 'charge' ? 7.5 : 4.5);
    this.knockT = 0.32;

    if (this.hp <= 0) this.#faint();
    return result;
  }

  applyKnock(dir, power) {
    this.vel.addScaledVector(dir, power);
    this.knockT = 0.42;
  }

  #faint() {
    if (this.fainted) return;
    this.fainted = true;
    this.faints++;
    this.hp = 0;
    this.action = null;
    this.guarding = false;
    this.faintT = 0;
    this.sfx.play('fail');
  }

  // Respawn en el campamento tras un desmayo.
  respawn() {
    this.pos.set(CAMP_POS.x + 2, 0, CAMP_POS.z + 2);
    this.hp = this.maxHp;
    this.stamina = this.maxStam;
    this.stamExhausted = false;
    this.sharpness = 1;
    this.potions = 5;
    this.fainted = false;
    this.invulnT = 2.5;
    this.burnT = 0;
    this.action = null;
    this.vel.set(0, 0, 0);
    this.hunter.modelPivot.rotation.set(0, 0, 0);
    this.#sheathe();
  }

  reset(spawnPos) {
    this.pos.copy(spawnPos || new THREE.Vector3(CAMP_POS.x, 0, CAMP_POS.z + 3));
    this.hp = this.maxHp;
    this.stamina = this.maxStam;
    this.stamExhausted = false;
    this.sharpness = 1;
    this.potions = 5;
    this.traps = 1;
    this.faints = 0;
    this.fainted = false;
    this.action = null;
    this.regenBuff = null;
    this.burnT = 0;
    this.invulnT = 0;
    this.vel.set(0, 0, 0);
    this.trail.samples.length = 0;
    this.hunter.modelPivot.rotation.set(0, 0, 0);
    this.#sheathe();
  }

  setWeaponLevel(lv) {
    this.weaponLevel = lv;
    this.sword.setLevel(lv);
    this.trail.setColor(this.sword.trailColor);
  }

  setArmorLevel(lv) {
    this.armorLevel = lv;
    PM.applyHunterArmor(this.hunter, lv);
  }

  // --- animación procedural del cazador -------------------------------------------
  #animate(dt, monster, sprint) {
    const P = this.hunter.parts;
    const speed = Math.hypot(this.vel.x, this.vel.z);
    const amp = THREE.MathUtils.clamp(speed / 4.3, 0, 1.3);
    this.walkPhase += dt * (2 + speed * 1.7);
    const a = this.action;

    // Pose base: ciclo de carrera + respiración.
    const s = Math.sin(this.walkPhase), s2 = Math.sin(this.walkPhase + Math.PI);
    let thighL = s * 0.55 * amp, thighR = s2 * 0.55 * amp;
    let shinL = 0.12 + Math.max(0, -s) * 0.75 * amp;
    let shinR = 0.12 + Math.max(0, -s2) * 0.75 * amp;
    let armLx = -0.15 + s2 * 0.45 * amp;
    let armRx = -0.15 + s * 0.45 * amp;
    let armLy = 0, armRy = 0;
    let armLz = 0.12, armRz = -0.14;
    let foreL = -0.35 - Math.max(0, s2) * 0.35 * amp;
    let foreR = -0.35 - Math.max(0, s) * 0.35 * amp;
    let torsoY = -s * 0.12 * amp;
    let torsoX = 0.05 + amp * 0.12 + Math.sin(this.animT * 1.9) * 0.015;
    let headX = -amp * 0.08 + Math.sin(this.animT * 1.4) * 0.02;
    let mountX = -2.1;
    let lam = 12;

    if (this.guarding) {
      armRx = -1.25; foreR = -0.55; armRz = -0.35;
      armLx = -1.0; armLz = 0.45; foreL = -0.7;
      torsoY = 0.28; torsoX = 0.14;
      thighL = 0.22; thighR = -0.22; shinL = 0.4; shinR = 0.4;
      mountX = -1.35;
      lam = 16;
    }

    if (a) {
      const k = a.t / a.dur;
      switch (a.type) {
        case 'draw':
          armRx = -1.8; armRy = -0.5; foreR = -0.9; torsoY = -0.35;
          lam = 20;
          break;
        case 'attack': {
          const def = a.def;
          lam = 26;
          const c = a.combo % 3;
          if (a.t < a.windup) {
            const w = a.t / a.windup;
            const e = 1 - (1 - w) * (1 - w);
            if (a.kind === 'heavy') {
              armRx = THREE.MathUtils.lerp(-0.15, -3.0, e);
              armRy = -0.45 * e; armLx = THREE.MathUtils.lerp(-0.15, -1.7, e); armLz = 0.5 * e;
              torsoY = THREE.MathUtils.lerp(0, -0.55, e);
              torsoX = 0.1 - 0.1 * e;
            } else if (c === 0) {
              armRx = THREE.MathUtils.lerp(-0.15, -2.85, e); torsoY = -0.45 * e;
              armLx = -1.4 * e;
            } else if (c === 1) {
              armRx = THREE.MathUtils.lerp(-0.15, -1.5, e); armRy = -1.15 * e; torsoY = -0.35 * e;
            } else {
              armRx = THREE.MathUtils.lerp(-0.15, 0.45, e); torsoY = 0.3 * e;
            }
          } else if (a.t <= a.activeEnd) {
            const q = (a.t - a.windup) / (a.activeEnd - a.windup);
            if (a.kind === 'heavy') {
              armRx = THREE.MathUtils.lerp(-3.0, 0.9, q); torsoY = THREE.MathUtils.lerp(-0.55, 0.55, q);
              armRy = THREE.MathUtils.lerp(-0.45, 0.15, q);
            } else if (c === 0) {
              armRx = THREE.MathUtils.lerp(-2.85, 0.75, q); torsoY = THREE.MathUtils.lerp(-0.45, 0.5, q);
            } else if (c === 1) {
              armRx = THREE.MathUtils.lerp(-1.5, -0.7, q); armRy = THREE.MathUtils.lerp(-1.15, 1.05, q);
              torsoY = THREE.MathUtils.lerp(-0.35, 0.35, q);
            } else {
              armRx = THREE.MathUtils.lerp(0.45, -2.5, q); torsoY = THREE.MathUtils.lerp(0.3, -0.35, q);
            }
            // Estela de corte.
            this.sword.tip.getWorldPosition(_v1);
            this.sword.base.getWorldPosition(_v2);
            this.trail.setColor(this.sword.trailColor);
            this.trail.push(_v2, _v1);
          } else {
            const q = (a.t - a.activeEnd) / Math.max(0.01, a.dur - a.activeEnd);
            armRx = THREE.MathUtils.lerp(0.6, -0.15, Math.min(1, q * 1.4));
            armRy *= 1 - q;
            torsoY *= 1 - q;
          }
          break;
        }
        case 'dodge':
          // Voltereta hacia delante.
          this.hunter.modelPivot.rotation.x = k * Math.PI * 2;
          thighL = -0.9; thighR = -0.9; shinL = 1.4; shinR = 1.4;
          armLx = -1.6; armRx = -1.6; foreL = -1.4; foreR = -1.4;
          torsoX = 0.5;
          break;
        case 'heal':
          armLx = -2.3; foreL = -1.1; headX = 0.12;
          torsoX = 0.02;
          break;
        case 'sharpen':
          thighL = -0.5; thighR = -0.5; shinL = 0.95; shinR = 0.95;
          armRx = -1.05 + Math.sin(a.t * 20) * 0.12; foreR = -0.5;
          armLx = -0.4; headX = 0.25;
          break;
        case 'carve':
          thighL = -0.55; thighR = -0.55; shinL = 1.0; shinR = 1.0;
          armRx = -0.7 + Math.sin(a.t * 9) * 0.25; foreR = -0.6;
          armLx = -0.5;
          break;
        case 'track':
          thighL = -0.8; thighR = -0.8; shinL = 1.3; shinR = 1.3;
          armLx = -1.0 + Math.sin(a.t * 6) * 0.1; foreL = -0.9;
          headX = 0.4;
          break;
        case 'trap':
          thighL = -0.6; thighR = -0.6; shinL = 1.1; shinR = 1.1;
          armLx = -0.8; armRx = -0.5;
          break;
        case 'guardbreak':
          torsoX = -0.25; torsoY = 0.3; armRx = -0.5;
          break;
      }
    }

    // Desmayo: caída.
    if (this.fainted) {
      this.faintT += dt;
      const k = Math.min(1, this.faintT / 0.7);
      this.hunter.modelPivot.rotation.x = k * 1.45;
      lam = 6;
      armLx = 0.4; armRx = 0.4; torsoX = 0.1;
    } else if (!this.action || this.action.type !== 'dodge') {
      dampR(this.hunter.modelPivot, 'x', 0, 14, dt);
    }

    // Aplicar pose.
    const A = this.hunter.parts;
    dampR(A.legL.thigh, 'x', thighL, lam, dt);
    dampR(A.legL.shin, 'x', shinL, lam, dt);
    dampR(A.legR.thigh, 'x', thighR, lam, dt);
    dampR(A.legR.shin, 'x', shinR, lam, dt);
    dampR(A.armL.upper, 'x', armLx, lam, dt);
    dampR(A.armL.upper, 'y', armLy, lam, dt);
    dampR(A.armL.upper, 'z', armLz, lam, dt);
    dampR(A.armL.fore, 'x', foreL, lam, dt);
    dampR(A.armR.upper, 'x', armRx, lam, dt);
    dampR(A.armR.upper, 'y', armRy, lam, dt);
    dampR(A.armR.upper, 'z', armRz, lam, dt);
    dampR(A.armR.fore, 'x', foreR, lam, dt);
    dampR(A.torso, 'y', torsoY, lam, dt);
    dampR(A.torso, 'x', torsoX, lam, dt);
    dampR(A.neckPivot, 'x', headX, lam, dt);
    dampR(A.handMount, 'x', mountX, 10, dt);

    // Capa y faldones (simulación secundaria).
    this.hunter.capeSim.update(dt, speed);
    for (let i = 0; i < A.tassets.length; i++) {
      const base = 0.1 + amp * (0.32 + Math.sin(this.walkPhase + i * 0.9) * 0.16);
      dampR(A.tassets[i], 'x', base, 8, dt);
    }
  }

  // Posición/rotación del modelo en el mundo.
  #applyRoot(dt) {
    const root = this.hunter.root;
    const ground = this.world.heightAt(this.pos.x, this.pos.z);
    root.position.set(this.pos.x, ground + 0.02, this.pos.z);
    root.rotation.y = this.yaw;
    // Inclinación suave con la pendiente.
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const hF = this.world.heightAt(this.pos.x + fx, this.pos.z + fz) - this.world.heightAt(this.pos.x - fx, this.pos.z - fz);
    const hR = this.world.heightAt(this.pos.x + fz, this.pos.z - fx) - this.world.heightAt(this.pos.x - fz, this.pos.z + fx);
    dampR(root, 'x', THREE.MathUtils.clamp(-Math.atan2(hF, 2) * 0.5, -0.3, 0.3), 6, dt);
    dampR(root, 'z', THREE.MathUtils.clamp(Math.atan2(hR, 2) * 0.5, -0.3, 0.3), 6, dt);
  }
}


