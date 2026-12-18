// ============================================================================
// Caza del Éter: Umbral de Ceniza — monsterAI.js
// Ignisaurio de Ceniza: máquina de estados completa
// PATROL → ALERT → NEUTRAL → TELEGRAPH → ATTACK → ENRAGED → EXHAUSTED /
// STAGGERED → DEFEATED / CAPTURED, con daño por partes, aturdimiento y botín.
// ============================================================================

import * as THREE from 'three';
import * as PM from './proceduralModels.js';
import { BEACON_POS } from './world.js';

export const MonsterState = {
  PATROL: 'PATROL', ALERT: 'ALERT', NEUTRAL: 'NEUTRAL', TELEGRAPH: 'TELEGRAPH',
  ATTACK: 'ATTACK', ENRAGED: 'ENRAGED', EXHAUSTED: 'EXHAUSTED', STAGGERED: 'STAGGERED',
  DEFEATED: 'DEFEATED', CAPTURED: 'CAPTURED',
};

// Definición de ataques: ventana de telegraph, duración, ventanas activas.
const ATTACKS = {
  claw: {
    key: 'claw', label: 'zarpazo', tele: 0.75, dur: 1.2,
    hitT0: 0.42, hitT1: 0.68, range: 4.4, arc: 1.1, dmg: 20, cd: 2.0,
  },
  tail: {
    key: 'tail', label: 'coletazo', tele: 0.85, dur: 1.35,
    hitT0: 0.4, hitT1: 0.78, range: 6.2, arc: 2.35, dmg: 22, cd: 3.0, behind: true,
  },
  charge: {
    key: 'charge', label: 'embestida', tele: 1.0, dur: 2.2,
    hitRange: 3.4, dmg: 26, speed: 14.0, cd: 4.5,
  },
  breath: {
    key: 'breath', label: 'aliento ígneo', tele: 1.15, dur: 3.6,
    range: 11.0, cone: 0.42, dmg: 7, cd: 5.5,
  },
};

const PART_DEFS = {
  cuerno: { hp: 340, hard: true, label: 'el cuerno del Ignisaurio' },
  cabeza: { hp: 560, label: 'la cabeza del Ignisaurio' },
  cola: { hp: 400, label: 'la cola del Ignisaurio' },
  alaIzq: { hp: 300, label: 'el ala izquierda' },
  alaDer: { hp: 300, label: 'el ala derecha' },
  patas: { hp: 720, label: 'las patas del Ignisaurio' },
};

// Esfera de impacto → grupo de parte destructible.
const SPHERE_TO_PART = {
  cuerno: 'cuerno', cabeza: 'cabeza', cuello: 'cabeza', torso: null, cola: 'cola',
  alaIzq: 'alaIzq', alaDer: 'alaDer',
  pataFI: 'patas', pataFD: 'patas', pataTI: 'patas', pataTD: 'patas',
};

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();

// Interpolación amortiguada de un Euler completo.
function dj(obj, x, y, z, lam, dt) {
  obj.rotation.x = THREE.MathUtils.damp(obj.rotation.x, x, lam, dt);
  obj.rotation.y = THREE.MathUtils.damp(obj.rotation.y, y, lam, dt);
  obj.rotation.z = THREE.MathUtils.damp(obj.rotation.z, z, lam, dt);
}

export class Monster {
  constructor({ world, sfx, onEvent, spawnPos }) {
    this.world = world;
    this.sfx = sfx;
    this.onEvent = onEvent || (() => {});
    this.name = 'Ignisaurio de Ceniza';

    this.model = PM.createIgnisaurio();
    world.scene.add(this.model.root);

    this.pos = new THREE.Vector3();
    this.facing = 0;
    this.speed = 0;
    this.walkPhase = 0;
    this.spawnPos = spawnPos.clone();

    // Hitboxes esféricas ancladas a huesos.
    const P = this.model.parts;
    this.hitSpheres = [
      { name: 'cuerno', obj: P.hornAnchor, r: 0.85 },
      { name: 'cabeza', obj: P.head, r: 0.85 },
      { name: 'cuello', obj: P.neckAnchor, r: 0.7 },
      { name: 'torso', obj: P.chestG, r: 1.4 },
      { name: 'cola', obj: P.tail[2], r: 0.65 },
      { name: 'alaIzq', obj: P.wingL.elbowAnchor, r: 0.95 },
      { name: 'alaDer', obj: P.wingR.elbowAnchor, r: 0.95 },
      { name: 'pataFI', obj: P.legFL.shin, r: 0.62 },
      { name: 'pataFD', obj: P.legFR.shin, r: 0.62 },
      { name: 'pataTI', obj: P.legBL.shin, r: 0.66 },
      { name: 'pataTD', obj: P.legBR.shin, r: 0.66 },
    ];

    // Ruta de patrulla por la mitad norte del valle + parada en el faro.
    this.patrol = [];
    const center = new THREE.Vector2(-26, 22);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      this.patrol.push(new THREE.Vector3(center.x + Math.cos(a) * 24, 0, center.y + Math.sin(a) * 24));
    }
    this.patrol.push(new THREE.Vector3(BEACON_POS.x, 0, BEACON_POS.z + 8));
    this.patrolIdx = 0;
    this.siphonT = 0;

    // Luz del aliento ígneo.
    this.breathLight = new THREE.PointLight(0xff7a3c, 0, 14, 1.8);
    world.scene.add(this.breathLight);

    this.reset(spawnPos);
  }

  reset(spawnPos) {
    this.state = MonsterState.PATROL;
    this.tState = 0;
    this.maxHp = 2100;
    this.hp = this.maxHp;
    this.parts = {};
    for (const k in PART_DEFS) {
      this.parts[k] = { hp: PART_DEFS[k].hp, max: PART_DEFS[k].hp, broken: false, label: PART_DEFS[k].label };
    }
    this.stun = 0;
    this.stunMax = 100;
    this.enrageMeter = 0;
    this.raged = false;
    this.rageT = 0;
    this.exhaustedT = 0;
    this.limp = false;
    this.carvable = false;
    this.dead = false;
    this.captured = false;
    this.attack = null;
    this.decideT = 1.0;
    this.cooldowns = { claw: 0, tail: 0, charge: 0, breath: 4 };
    this.hitDone = false;
    this.lastBreathTick = 0;
    this.chargeDir = new THREE.Vector3();
    this.moveTarget = null;
    this.bodyBob = 0;
    this.tGlobal = 0;
    this.roarFired = false;
    this.chargeSkid = false;
    this.orbitSide = 1;
    this.hurt = false;
    this.deadSink = 0;
    this.staggerDur = 4.4;
    this.wingK = 0;

    this.pos.copy(spawnPos);
    this.model.root.position.copy(this.pos);
    this.model.root.rotation.set(0, 0, 0);
    this.model.bodyPivot.rotation.set(0, 0, 0);
    this.model.bodyPivot.position.set(0, 0, 0);
    this.facing = Math.atan2(-spawnPos.x, -spawnPos.z);
    // Restaurar visibilidad de partes rotas de una misión anterior.
    const P = this.model.parts;
    this.model.broken = { cuerno: false, cabeza: false, cola: false, alaIzq: false, alaDer: false, patas: false };
    P.hornR.visible = true;
    P.headScorch.visible = false;
    P.crest.forEach(c => c.visible = true);
    for (let i = 0; i < P.tail.length; i++) P.tail[i].visible = true;
    P.tailStump.visible = false;
    for (const mem of [P.membraneL, P.membraneR]) {
      mem.mesh.scale.set(1, 1, 1);
    }
    // Membranas: restaurar opacidad clonando el material compartido original.
    P.membraneL.mesh.material = this.model.mats.membrane;
    P.membraneR.mesh.material = this.model.mats.membrane;
    this.model.setEyeGlow(1);
    this.model.setCrackGlow(0.35);
    this.patrolIdx = 0;
    this.siphonT = 0;
  }

  // --- utilidades -------------------------------------------------------------
  setState(s) {
    this.state = s;
    this.tState = 0;
  }

  get speedMult() {
    let m = 1;
    if (this.raged) m *= 1.3;
    if (this.state === MonsterState.EXHAUSTED) m *= 0.55;
    if (this.limp) m *= 0.72;
    return m;
  }

  distToPlayer(player) {
    return this.pos.distanceTo(player.pos);
  }

  getHeadPos(out = new THREE.Vector3()) {
    this.model.parts.head.getWorldPosition(out);
    return out;
  }

  getMouthPos(out = new THREE.Vector3()) {
    this.model.parts.mouthAnchor.getWorldPosition(out);
    return out;
  }

  // Posiciones de impacto en coordenadas de mundo (las calcula combat).
  getHitSpheresWorld() {
    const out = [];
    for (const hs of this.hitSpheres) {
      if (!hs.obj.visible) continue;
      // La cola rota deja de ser golpeable desde el segmento cortado.
      if (hs.name === 'cola' && this.parts.cola.broken) {
        hs.obj.getWorldPosition(_v1);
        out.push({ name: hs.name, pos: _v1.clone(), r: hs.r * 0.7, cut: true });
        continue;
      }
      hs.obj.getWorldPosition(_v1);
      out.push({ name: hs.name, pos: _v1.clone(), r: hs.r });
    }
    return out;
  }

  isPartHard(sphereName) {
    return sphereName === 'cuerno';
  }

  statusLabel() {
    if (this.dead) return 'Abatido';
    if (this.captured) return 'Capturado';
    if (this.raged) return '¡Enfurecido!';
    if (this.state === MonsterState.STAGGERED) return 'Aturdido';
    if (this.state === MonsterState.EXHAUSTED) return 'Agotado';
    if (this.state === MonsterState.TELEGRAPH) return 'Preparando ataque…';
    if (this.state === MonsterState.ATTACK) return 'Atacando';
    if (this.state === MonsterState.ALERT) return '¡Alerta!';
    if (this.state === MonsterState.PATROL) return 'En su territorio';
    return this.limp ? 'Debilitado' : 'Combativo';
  }

  // --- daño entrante ------------------------------------------------------------
  takeDamage(sphereName, dmg, opts = {}) {
    if (this.dead || this.captured) return { broke: null, staggered: false, dead: false };
    const partKey = SPHERE_TO_PART[sphereName];
    const events = { broke: null, staggered: false, dead: false };

    // Provocación: un golpe en patrulla lo despierta.
    if (this.state === MonsterState.PATROL) {
      this.setState(MonsterState.ALERT);
      this.onEvent('provoked');
    }

    let applied = dmg * (this.state === MonsterState.EXHAUSTED || this.state === MonsterState.STAGGERED ? 1.25 : 1);
    this.hp -= applied;

    // Daño de parte (los golpes pesados rompen más rápido).
    if (partKey && !this.parts[partKey].broken) {
      this.parts[partKey].hp -= applied * (opts.heavy ? 1.75 : 1);
      if (this.parts[partKey].hp <= 0) {
        this.parts[partKey].broken = true;
        PM.applyMonsterBreak(this.model, partKey);
        events.broke = partKey;
        this.hitSphereFx(partKey);
      }
    }

    // Aturdimiento por golpes en la cabeza.
    if (partKey === 'cabeza' || partKey === 'cuerno') {
      this.stun += applied * 0.42;
      if (this.stun >= this.stunMax) {
        this.stun = 0;
        events.staggered = true;
      }
    }

    // Furia: se acumula con el daño recibido.
    if (!this.raged) {
      this.enrageMeter += applied * 0.055;
    }

    if (this.hp <= this.maxHp * 0.25) this.limp = true;
    if (this.hp < this.maxHp * 0.5) this.hurt = true;

    // Aturdimiento por acumulación en la cabeza.
    if (events.staggered) {
      this.attack = null;
      this.breathLight.intensity = 0;
      this.staggerDur = 4.4;
      this.setState(MonsterState.STAGGERED);
      this.onEvent('staggered');
      this.sfx.play('stagger');
    } else if (events.broke) {
      // Romper una parte provoca un flinch que puede cancelar el ataque.
      if (Math.random() < 0.5 && (this.state === MonsterState.ATTACK || this.state === MonsterState.TELEGRAPH)) {
        this.attack = null;
        this.breathLight.intensity = 0;
        this.staggerDur = 2.6;
        this.setState(MonsterState.STAGGERED);
      }
    }

    if (this.hp <= 0) {
      this.hp = 0;
      events.dead = true;
    }
    return events;
  }

  hitSphereFx(partKey) {
    const P = this.model.parts;
    const anchor = { cuerno: P.hornAnchor, cabeza: P.head, cola: P.tail[2], alaIzq: P.wingL.elbowAnchor, alaDer: P.wingR.elbowAnchor, patas: P.legFL.shin }[partKey];
    if (anchor) {
      anchor.getWorldPosition(_v2);
      this.world.spawnBurst('chunk', _v2, { count: 16, spread: 0.7 });
    }
  }

  // --- botín --------------------------------------------------------------------
  breakLoot(partKey) {
    const loot = [{ id: 'escamaIgnia', qty: 2 }];
    switch (partKey) {
      case 'cuerno': loot.push({ id: 'cuernoUmbral', qty: 1 }); break;
      case 'cola': if (Math.random() < 0.45) loot.push({ id: 'nucleoBrasa', qty: 1 }); break;
      case 'alaIzq': case 'alaDer': loot.push({ id: 'membranaCeniza', qty: 1 }); break;
      case 'patas': loot.push({ id: 'garraCeniza', qty: 1 }); break;
      case 'cabeza': if (Math.random() < 0.25) loot.push({ id: 'nucleoBrasa', qty: 1 }); break;
    }
    return loot;
  }

  carveLoot() {
    const loot = [{ id: 'escamaIgnia', qty: 2 }];
    if (Math.random() < 0.35) loot.push({ id: 'garraCeniza', qty: 1 });
    if (Math.random() < 0.18) loot.push({ id: 'nucleoBrasa', qty: 1 });
    if (Math.random() < 0.08) loot.push({ id: 'ojoEter', qty: 1 });
    return loot;
  }

  captureLoot() {
    const loot = [{ id: 'escamaIgnia', qty: 4 }, { id: 'nucleoBrasa', qty: 1 }, { id: 'membranaCeniza', qty: 1 }];
    if (Math.random() < 0.4) loot.push({ id: 'ojoEter', qty: 1 });
    return loot;
  }

  // --- movimiento ----------------------------------------------------------------
  moveToward(target, speed, dt, turnRate = 2.0, stopDist = 0.8) {
    const dx = target.x - this.pos.x, dz = target.z - this.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= stopDist) { this.speed = 0; return true; }
    this.#turnToward(target, turnRate, dt);
    if (Math.abs(this.#angleTo(target)) < 1.15) {
      this.speed = speed;
      this.pos.x += Math.sin(this.facing) * speed * dt;
      this.pos.z += Math.cos(this.facing) * speed * dt;
      this.#clampZone();
    } else {
      this.speed = speed * 0.25;
    }
    return false;
  }

  #turnToward(target, turnRate, dt) {
    let d = this.#angleTo(target);
    d = THREE.MathUtils.euclideanModulo(d + Math.PI, Math.PI * 2) - Math.PI;
    this.facing += THREE.MathUtils.clamp(d, -turnRate * dt, turnRate * dt);
  }

  #angleTo(target) {
    // Ángulo más corto hacia el objetivo, normalizado a (-PI, PI].
    let a = Math.atan2(target.x - this.pos.x, target.z - this.pos.z) - this.facing;
    return THREE.MathUtils.euclideanModulo(a + Math.PI, Math.PI * 2) - Math.PI;
  }

  #clampZone() {
    const d = Math.hypot(this.pos.x, this.pos.z);
    if (d > 88) { this.pos.x *= 88 / d; this.pos.z *= 88 / d; }
  }

  // --- ciclo principal -------------------------------------------------------------
  update(dt, player) {
    this.tState += dt;
    this.decideT -= dt;
    for (const k in this.cooldowns) this.cooldowns[k] = Math.max(0, this.cooldowns[k] - dt);

    if (this.dead) { this.#animDeath(dt); this.#applyCommon(dt); return; }
    if (this.captured) { this.#animCaptured(dt); this.#applyCommon(dt); return; }

    // Furia: por medidor lleno o al bajar de la mitad de vida (una vez).
    if (!this.raged && this.state !== MonsterState.ENRAGED && this.enrageMeter >= 100) {
      this.#startRage();
    }

    switch (this.state) {
      case MonsterState.PATROL: this.#updatePatrol(dt, player); break;
      case MonsterState.ALERT: this.#updateAlert(dt, player); break;
      case MonsterState.NEUTRAL: this.#updateNeutral(dt, player); break;
      case MonsterState.TELEGRAPH: this.#updateTelegraph(dt, player); break;
      case MonsterState.ATTACK: this.#updateAttack(dt, player); break;
      case MonsterState.ENRAGED: this.#updateEnragedRoar(dt, player); break;
      case MonsterState.EXHAUSTED: this.#updateExhausted(dt, player); break;
      case MonsterState.STAGGERED: this.#updateStaggered(dt, player); break;
    }
    this.#applyCommon(dt, player);
  }

  #startRage() {
    this.setState(MonsterState.ENRAGED);
    this.enrageMeter = 0;
    this.onEvent('enraged');
    this.sfx.play('roar');
  }

  die() {
    if (this.dead) return;
    this.dead = true;
    this.attack = null;
    this.setState(MonsterState.DEFEATED);
    this.onEvent('defeated');
    this.sfx.play('break');
    const p = this.pos.clone().setY(this.pos.y + 2);
    this.world.spawnBurst('ember', p, { count: 40, spread: 2.5 });
    this.world.spawnShockwave(p, { maxR: 10, dur: 1.2 });
  }

  capture() {
    if (this.dead || this.captured) return;
    this.captured = true;
    this.attack = null;
    this.setState(MonsterState.CAPTURED);
    this.onEvent('captured');
    this.sfx.play('capture');
    const p = this.pos.clone().setY(this.pos.y + 2.5);
    this.world.spawnBurst('jade', p, { count: 44, spread: 2.4 });
    this.world.spawnShockwave(p, { color: 0x9fd8c8, maxR: 12, dur: 1.4 });
  }

  // --- estados ------------------------------------------------------------------------
  #updatePatrol(dt, player) {
    // Absorbiendo energía del faro en ruinas.
    if (this.siphonT > 0) {
      this.siphonT -= dt;
      this.speed = 0;
      this.#poseSiphon(dt);
      if (Math.random() < dt * 5) {
        const P = this.model.parts;
        P.chestG.getWorldPosition(_v2);
        _v2.y += 1.2;
        this.world.spawnBurst('ember', _v2, { count: 2, spread: 1.2 });
      }
      if (this.siphonT <= 0) this.patrolIdx = (this.patrolIdx + 1) % this.patrol.length;
      return;
    }
    const wp = this.patrol[this.patrolIdx];
    const arrived = this.moveToward(wp, 2.3 * this.speedMult, dt, 1.5);
    this.#poseWalk(dt, 0.55);
    if (arrived) {
      if (this.patrolIdx === this.patrol.length - 1) this.siphonT = 3.5;
      else this.patrolIdx = (this.patrolIdx + 1) % this.patrol.length;
    }
    // Detección del cazador.
    if (this.distToPlayer(player) < 24) {
      this.setState(MonsterState.ALERT);
      this.onEvent('detect');
    }
  }

  #updateAlert(dt, player) {
    this.speed = 0;
    this.#turnToward(player.pos, 3.0, dt);
    const k = this.tState;
    // Rugido: onda expansiva + empuje.
    if (k >= 0.55 && !this.roarFired) {
      this.roarFired = true;
      this.sfx.play('roar');
      this.onEvent('roar');
      const hp = this.getHeadPos(_v1).clone().setY(this.pos.y + 3);
      this.world.spawnShockwave(hp, { maxR: 12, dur: 0.9 });
      const d = this.distToPlayer(player);
      if (d < 11) {
        const dir = new THREE.Vector3().subVectors(player.pos, this.pos).setY(0).normalize();
        player.applyKnock(dir, 7);
      }
    }
    this.#poseRoar(dt, THREE.MathUtils.clamp(k / 0.55, 0, 1));
    if (k > 1.9) {
      this.roarFired = false;
      this.setState(MonsterState.NEUTRAL);
      this.onEvent('engaged');
    }
  }

  #updateNeutral(dt, player) {
    const d = this.distToPlayer(player);
    this.#turnToward(player.pos, 2.4, dt);

    // Enloquecido con duración limitada → después, agotado.
    if (this.raged) {
      this.rageT -= dt;
      if (this.rageT <= 0) {
        this.raged = false;
        this.setState(MonsterState.EXHAUSTED);
        this.exhaustedT = 12;
        return;
      }
    }

    // Captura: si está debilitado y la trampa está cerca, camina hacia ella.
    if (this.limp && this.world.trap && this.world.trap.armed) {
      const td = this.pos.distanceTo(this.world.trap.pos);
      if (td < 9 && td > 3.2) {
        this.moveToward(this.world.trap.pos, 2.6, dt, 1.6);
        this.#poseWalk(dt, 0.7);
        return;
      }
      if (td <= 3.4) {
        this.world.triggerTrap();
        this.capture();
        return;
      }
    }

    // Posicionamiento: acercarse a media distancia, acecho orbital de cerca.
    if (d > 13) {
      this.moveToward(player.pos, 4.6 * this.speedMult, dt, 2.2);
      this.#poseWalk(dt, 1.0);
    } else if (d < 3.4) {
      const away = _v1.copy(this.pos).sub(player.pos).setY(0).normalize().multiplyScalar(5).add(this.pos);
      this.moveToward(away, 2.4 * this.speedMult, dt, 1.8);
      this.#poseWalk(dt, 0.6);
    } else {
      this.speed = 0.9 * this.speedMult;
      const side = this.orbitSide || 1;
      const perp = _v1.set(-(player.pos.z - this.pos.z), 0, player.pos.x - this.pos.x).normalize();
      this.pos.x += perp.x * this.speed * side * dt;
      this.pos.z += perp.z * this.speed * side * dt;
      this.#clampZone();
      this.#poseWalk(dt, 0.4);
      if (Math.random() < dt * 0.4) this.orbitSide = -side;
    }

    // Selección de ataque por rango y enfriamientos.
    if (this.decideT <= 0) {
      const opts = [];
      if (d < 7) {
        if (this.cooldowns.claw <= 0) opts.push([ATTACKS.claw, 3]);
        if (this.cooldowns.tail <= 0 && !this.parts.cola.broken) opts.push([ATTACKS.tail, 2.4]);
        if (this.cooldowns.breath <= 0 && d > 3.5) opts.push([ATTACKS.breath, this.raged ? 3.2 : 1.4]);
      } else if (d < 17) {
        if (this.cooldowns.charge <= 0) opts.push([ATTACKS.charge, 2.6]);
        if (this.cooldowns.breath <= 0) opts.push([ATTACKS.breath, this.raged ? 2.8 : 1.0]);
      } else {
        if (this.cooldowns.charge <= 0) opts.push([ATTACKS.charge, 2.2]);
      }
      if (opts.length) {
        let total = 0;
        for (const o of opts) total += o[1];
        let r = Math.random() * total;
        let chosen = opts[0][0];
        for (const o of opts) { r -= o[1]; if (r <= 0) { chosen = o[0]; break; } }
        this.attack = { def: chosen, t: 0, tele: chosen.tele * (this.raged ? 0.72 : 1) };
        this.hitDone = false;
        this.setState(MonsterState.TELEGRAPH);
        this.onEvent('telegraph', chosen.label);
      } else {
        this.moveToward(player.pos, 4.6 * this.speedMult, dt, 2.4);
      }
      this.decideT = (this.raged ? 0.55 : 1.0) + Math.random() * 0.7;
    }
  }

  #updateTelegraph(dt, player) {
    const a = this.attack;
    this.speed = 0;
    // La embestida fija su dirección al final del telegraph.
    if (a.def.key !== 'charge') this.#turnToward(player.pos, 2.6, dt);
    const k = a.t / a.tele;
    this.#poseTelegraph(a.def.key, k, dt);
    // Aviso de partículas en la extremidad que va a golpear.
    if (Math.random() < dt * 10) {
      const P = this.model.parts;
      const src = a.def.key === 'claw' ? P.legFR.foot : a.def.key === 'tail' ? P.tail[3] : P.mouthAnchor;
      src.getWorldPosition(_v2);
      this.world.spawnBurst('ember', _v2, { count: 1, spread: 0.3 });
    }
    a.t += dt;
    if (a.t >= a.tele) {
      if (a.def.key === 'charge') {
        this.chargeDir.copy(player.pos).sub(this.pos).setY(0).normalize();
        this.sfx.play('swingHeavy');
      }
      this.setState(MonsterState.ATTACK);
      this.attack.t = 0;
      this.lastBreathTick = 0;
    }
  }

  #updateAttack(dt, player) {
    const a = this.attack;
    const def = a.def;
    a.t += dt;
    const k = a.t / def.dur;

    switch (def.key) {
      case 'claw': {
        this.#poseClaw(k, dt);
        if (k >= def.hitT0 / def.dur && k <= def.hitT1 / def.dur && !this.hitDone) {
          const P = this.model.parts;
          P.legFR.foot.getWorldPosition(_v2);
          if (Math.random() < dt * 20) this.world.spawnBurst('dust', _v2, { count: 3, spread: 0.8 });
          if (this.#playerInArc(_v2, this.facing, player.pos, def.range, def.arc)) {
            this.hitDone = true;
            const dir = new THREE.Vector3().subVectors(player.pos, this.pos).setY(0).normalize();
            player.takeHit(def.dmg * (this.raged ? 1.25 : 1), dir, { type: 'claw' });
          }
        }
        break;
      }
      case 'tail': {
        this.#poseTail(k, dt);
        if (k >= def.hitT0 / def.dur && k <= def.hitT1 / def.dur && !this.hitDone) {
          const P = this.model.parts;
          P.tail[2].getWorldPosition(_v2);
          if (Math.random() < dt * 16) this.world.spawnBurst('dust', _v2, { count: 2, spread: 0.9 });
          if (this.#playerInArc(this.pos, this.facing + Math.PI, player.pos, def.range, def.arc)) {
            this.hitDone = true;
            const dir = new THREE.Vector3().subVectors(player.pos, this.pos).setY(0).normalize();
            player.takeHit(def.dmg * (this.raged ? 1.25 : 1), dir, { type: 'tail' });
          }
        }
        break;
      }
      case 'charge': {
        this.#poseChargeRun(dt);
        // Corrección de rumbo suave al inicio.
        if (a.t < 0.8) {
          const want = new THREE.Vector3().subVectors(player.pos, this.pos).setY(0).normalize();
          this.chargeDir.lerp(want, Math.min(1, dt * 0.9)).normalize();
        }
        const spd = def.speed * (this.raged ? 1.15 : 1) * (this.limp ? 0.75 : 1);
        this.pos.x += this.chargeDir.x * spd * dt;
        this.pos.z += this.chargeDir.z * spd * dt;
        this.facing = Math.atan2(this.chargeDir.x, this.chargeDir.z);
        this.speed = spd;
        this.#clampZone();
        if (Math.random() < dt * 22) {
          this.world.spawnBurst('dust', this.pos.clone().setY(this.pos.y + 0.4), { count: 3, spread: 1.6 });
        }
        if (!this.hitDone && this.distToPlayer(player) < def.hitRange) {
          this.hitDone = true;
          const dir = this.chargeDir.clone();
          player.takeHit(def.dmg * (this.raged ? 1.25 : 1), dir, { type: 'charge' });
        }
        // Derrape final.
        if (k > 0.72 && !this.chargeSkid) {
          this.chargeSkid = true;
          this.world.spawnBurst('dust', this.pos.clone().setY(this.pos.y + 0.6), { count: 14, spread: 2.2 });
        }
        break;
      }
      case 'breath': {
        this.#poseBreath(k, dt, player);
        const mouth = this.getMouthPos(_v1).clone();
        const dir = new THREE.Vector3().subVectors(
          _v2.copy(player.pos).setY(player.pos.y + 1.1), mouth
        ).normalize();
        this.world.spawnFireStream(mouth, dir, 10 * (this.raged ? 1.2 : 1));
        this.breathLight.position.copy(mouth).addScaledVector(dir, 1.2);
        this.breathLight.intensity = 3.2;
        this.lastBreathTick += dt;
        if (this.lastBreathTick > 0.35) {
          this.lastBreathTick = 0;
          const rel = new THREE.Vector3().subVectors(player.pos, mouth);
          const d = rel.length();
          if (d < def.range) {
            rel.normalize();
            const cos = rel.dot(dir);
            if (cos > Math.cos(def.cone)) {
              player.takeHit(def.dmg, dir, { type: 'fire' });
            }
          }
          // Escorchados en el suelo.
          if (Math.random() < 0.5) {
            const sc = mouth.clone().addScaledVector(dir, 2 + Math.random() * 7);
            sc.y = 0;
            this.world.spawnScorch(sc);
          }
        }
        break;
      }
    }

    if (a.t >= def.dur) {
      this.breathLight.intensity = 0;
      this.chargeSkid = false;
      this.cooldowns[def.key] = def.cd * (this.raged ? 0.75 : 1);
      this.attack = null;
      this.setState(MonsterState.NEUTRAL);
      this.decideT = 0.5 + Math.random() * 0.8;
    }
  }

  #updateEnragedRoar(dt, player) {
    this.speed = 0;
    if (this.tState >= 0.6 && !this.roarFired) {
      this.roarFired = true;
      this.sfx.play('roar');
      this.onEvent('roar');
      const p = this.pos.clone().setY(this.pos.y + 3);
      this.world.spawnShockwave(p, { maxR: 13, dur: 0.9, color: 0xff5a2a });
      const d = this.distToPlayer(player);
      if (d < 12) {
        const dir = new THREE.Vector3().subVectors(player.pos, this.pos).setY(0).normalize();
        player.applyKnock(dir, 8);
      }
    }
    this.#poseRoar(dt, THREE.MathUtils.clamp(this.tState / 0.6, 0, 1));
    if (this.tState > 2.2) {
      this.roarFired = false;
      this.raged = true;
      this.rageT = 22;
      this.setState(MonsterState.NEUTRAL);
    }
  }

  #updateExhausted(dt, player) {
    this.speed = 0;
    this.exhaustedT -= dt;
    this.#turnToward(player.pos, 0.8, dt);
    this.#poseExhausted(dt);
    // Baba de agotamiento.
    if (Math.random() < dt * 2.5) {
      const m = this.getMouthPos(_v1).clone();
      this.world.spawnBurst('dust', m, { count: 1, spread: 0.15 });
    }
    if (this.exhaustedT <= 0) this.setState(MonsterState.NEUTRAL);
  }

  #updateStaggered(dt, player) {
    this.speed = 0;
    this.#poseStaggered(dt);
    if (this.tState > this.staggerDur) this.setState(MonsterState.NEUTRAL);
  }

  #playerInArc(origin, yaw, target, range, halfArc) {
    const dx = target.x - origin.x, dz = target.z - origin.z;
    const d = Math.hypot(dx, dz);
    if (d > range) return false;
    if (d < 0.5) return true;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const cos = (dx * fx + dz * fz) / d;
    return cos > Math.cos(halfArc);
  }

  // --- animación procedural ------------------------------------------------------
  // Todos los huesos se mueven por "damp" hacia pose-objetivo, así los estados
  // se funden solos sin máquina de transiciones extra.

  #applyCommon(dt, player = null) {
    const P = this.model.parts;
    this.tGlobal += dt;
    this.walkPhase += dt * (1.4 + this.speed * 0.95);

    const ground = this.world.heightAt(this.pos.x, this.pos.z);
    const bob = Math.sin(this.walkPhase * 2) * 0.05 * THREE.MathUtils.clamp(this.speed / 3, 0, 1);
    this.model.root.position.set(this.pos.x, ground + bob - this.deadSink, this.pos.z);
    this.model.root.rotation.y = this.facing;

    // Inclinación siguiendo la pendiente del terreno.
    if (!this.dead) {
      const fx = Math.sin(this.facing), fz = Math.cos(this.facing);
      const hF = this.world.heightAt(this.pos.x + fx * 2, this.pos.z + fz * 2) - this.world.heightAt(this.pos.x - fx * 2, this.pos.z - fz * 2);
      const hR = this.world.heightAt(this.pos.x + fz * 2, this.pos.z - fx * 2) - this.world.heightAt(this.pos.x - fz * 2, this.pos.z + fx * 2);
      this.model.root.rotation.x = THREE.MathUtils.damp(this.model.root.rotation.x, -Math.atan2(hF, 4) * 0.7, 5, dt);
      this.model.root.rotation.z = THREE.MathUtils.damp(this.model.root.rotation.z, Math.atan2(hR, 4) * 0.7, 5, dt);
    }

    this.model.updateMembranes();

    // Humor → ojos y grietas emisivas.
    let mood = 1;
    if (this.raged) mood = 2.4;
    else if (this.state === MonsterState.EXHAUSTED) mood = 0.55;
    else if (this.hurt) mood = 1.5;
    if (this.limp && !this.raged) mood = Math.min(mood, 0.8);
    const flick = 1 + Math.sin(this.tGlobal * 15.7) * 0.06;
    this.model.setEyeGlow(this.dead ? 0.15 : mood * flick);
    let crack = this.raged ? 1.7 : 0.35;
    const atk = this.attack && this.attack.def ? this.attack.def.key : null;
    if (atk === 'breath' || (this.state === MonsterState.TELEGRAPH && atk === 'breath')) crack = 2.3;
    this.model.setCrackGlow(this.dead ? 0.08 : crack * flick);
  }

  #poseLegs(dt, mode) {
    const P = this.model.parts;
    const ph = this.walkPhase;
    const s = Math.sin(ph), s2 = Math.sin(ph + Math.PI);
    const amp = mode === 'walk' ? THREE.MathUtils.clamp(this.speed / 4, 0.25, 1) : 0;
    // Cojera si las patas están rotas.
    const limpK = this.parts.patas.broken ? 0.55 : 1;
    const t = {
      FL: mode === 'walk' ? s * 0.42 * amp * limpK : 0,
      FR: mode === 'walk' ? s2 * 0.42 * amp : 0,
      BL: mode === 'walk' ? s2 * 0.4 * amp * limpK : 0,
      BR: mode === 'walk' ? s * 0.4 * amp : 0,
    };
    const crouch = mode === 'crouch' ? -0.22 : 0;
    const legs = { FL: P.legFL, FR: P.legFR, BL: P.legBL, BR: P.legBR };
    for (const k in legs) {
      const swing = t[k] + crouch;
      dj(legs[k].thigh, swing, 0, 0, 14, dt);
      const bend = mode === 'walk' ? 0.22 + Math.max(0, -Math.sin(ph + (k === 'FL' || k === 'BR' ? 0 : Math.PI))) * 0.4
        : mode === 'crouch' ? 0.55 : 0.25;
      dj(legs[k].shin, bend, 0, 0, 14, dt);
      dj(legs[k].foot, mode === 'walk' ? -bend * 0.4 : 0, 0, 0, 12, dt);
    }
  }

  #poseNeck(dt, n1x, n2x, headX, jawOpen, turn = 0) {
    const P = this.model.parts;
    dj(P.neck1, n1x, turn * 0.5, 0, 9, dt);
    dj(P.neck2, n2x, turn * 0.5, 0, 9, dt);
    dj(P.head, headX, turn * 0.35, 0, 9, dt);
    P.jaw.rotation.x = THREE.MathUtils.damp(P.jaw.rotation.x, jawOpen, 14, dt);
  }

  #poseWings(dt, kTarget) {
    const P = this.model.parts;
    this.wingK = THREE.MathUtils.damp(this.wingK, kTarget, 5, dt);
    const k = this.wingK;
    const L = (a, b) => THREE.MathUtils.lerp(a, b, k);
    const wings = [
      [P.wingL, -1, this.parts.alaIzq.broken],
      [P.wingR, 1, this.parts.alaDer.broken],
    ];
    for (const [wing, side, broken] of wings) {
      let kk = broken ? Math.min(k, 0.12) : k;
      const flap = Math.sin(this.tGlobal * (2 + kk * 3)) * 0.06 * kk;
      const sy = THREE.MathUtils.lerp(0.85, 0.12, kk) * side;
      const sz = THREE.MathUtils.lerp(0.12, 0.72, kk) * side;
      const sx = THREE.MathUtils.lerp(0.12, -0.08, kk);
      dj(wing.shoulder, sx, sy, sz, 6, dt);
      dj(wing.bone1, 0, THREE.MathUtils.lerp(0.95, 0.06, kk) * side, flap * side, 6, dt);
      dj(wing.bone2, 0, THREE.MathUtils.lerp(2.15, 0.22, kk) * side, THREE.MathUtils.lerp(0, -0.18, kk) * side, 6, dt);
      if (broken) wing.shoulder.rotation.z -= 0.18 * side;
    }
  }

  #poseTailSegs(dt, curl = 0, lift = 0.05, swayAmt = 1) {
    const P = this.model.parts;
    const n = P.tail.length;
    for (let i = 0; i < n; i++) {
      const sway = Math.sin(this.tGlobal * 1.5 + i * 0.55) * 0.09 * swayAmt;
      dj(P.tail[i], lift + (i / n) * lift * 0.5, sway + curl * 0.55 * (i + 1) / n, 0, 9, dt);
    }
  }

  // --- poses por estado -------------------------------------------------------
  #poseWalk(dt, intensity = 1) {
    this.#poseLegs(dt, 'walk');
    this.#poseNeck(dt, -0.12 * intensity, -0.06, 0.04, 0.04);
    this.#poseTailSegs(dt, 0, 0.04, 0.6 + intensity);
    this.#poseWings(dt, 0.05);
    dj(this.model.bodyPivot, 0.02, 0, 0, 8, dt);
  }

  #poseSiphon(dt) {
    this.#poseLegs(dt, 'stand');
    this.#poseNeck(dt, -0.55, -0.35, -0.1, 0.35, Math.sin(this.tGlobal * 2) * 0.1);
    this.#poseTailSegs(dt, 0, 0.12, 0.3);
    this.#poseWings(dt, 0.45);
    dj(this.model.bodyPivot, -0.05, Math.sin(this.tGlobal * 5) * 0.012, 0, 8, dt);
  }

  #poseRoar(dt, k) {
    this.#poseLegs(dt, 'crouch');
    this.#poseNeck(dt, -0.8 * k, -0.28 * k, -0.15 * k, 0.55 * k);
    this.#poseTailSegs(dt, 0, 0.18 * k, 0.5);
    this.#poseWings(dt, 0.85 * k);
    dj(this.model.bodyPivot, -0.06 * k, 0, 0, 7, dt);
  }

  #poseTelegraph(key, k, dt) {
    switch (key) {
      case 'claw':
        this.#poseLegs(dt, 'stand');
        dj(this.model.parts.legFR.thigh, -1.3 * k, 0, -0.3, 16, dt);
        dj(this.model.parts.legFR.shin, 0.9 * k, 0, 0, 16, dt);
        this.#poseNeck(dt, -0.15, 0.1, 0.05, 0.15);
        this.#poseTailSegs(dt, -0.2 * k, 0.1);
        this.#poseWings(dt, 0.35);
        dj(this.model.bodyPivot, 0, 0.22 * k, 0, 9, dt);
        break;
      case 'tail':
        this.#poseLegs(dt, 'crouch');
        this.#poseNeck(dt, 0.15, 0.05, 0, 0.1);
        this.#poseTailSegs(dt, 0.55 * k, 0.05, 0.2);
        this.#poseWings(dt, 0.15);
        dj(this.model.bodyPivot, 0, 0, 0, 9, dt);
        break;
      case 'charge':
        this.#poseLegs(dt, 'crouch');
        this.#poseNeck(dt, 0.42, 0.12, 0.05, 0.1);
        this.#poseTailSegs(dt, 0, -0.04, 0.4);
        this.#poseWings(dt, 0.5 * k);
        dj(this.model.bodyPivot, 0.13 * k, 0, 0, 9, dt);
        break;
      case 'breath':
        this.#poseLegs(dt, 'stand');
        this.#poseNeck(dt, -0.85 * k, -0.15 * k, 0.05, 0.32 * k);
        this.#poseTailSegs(dt, 0, 0.1, 0.4);
        this.#poseWings(dt, 0.5 * k);
        dj(this.model.bodyPivot, -0.07 * k, 0, 0, 9, dt);
        break;
    }
  }

  #poseClaw(k, dt) {
    const P = this.model.parts;
    let thigh;
    if (k < 0.3) thigh = THREE.MathUtils.lerp(0, -1.35, k / 0.3);
    else if (k < 0.52) thigh = THREE.MathUtils.lerp(-1.35, 1.05, (k - 0.3) / 0.22);
    else thigh = THREE.MathUtils.lerp(1.05, 0, Math.min(1, (k - 0.52) / 0.48));
    this.#poseLegs(dt, 'stand');
    dj(P.legFR.thigh, thigh, 0, -0.2, 24, dt);
    dj(P.legFR.shin, Math.max(0.2, -thigh * 0.55), 0, 0, 24, dt);
    this.#poseNeck(dt, -0.1, 0.08, 0.05, 0.2);
    this.#poseTailSegs(dt, -0.25, 0.08, 0.4);
    this.#poseWings(dt, 0.3);
    dj(this.model.bodyPivot, 0, k < 0.3 ? 0.22 : -0.24, 0, 12, dt);
  }

  #poseTail(k, dt) {
    this.#poseLegs(dt, k < 0.45 ? 'crouch' : 'stand');
    let curl;
    if (k < 0.3) curl = THREE.MathUtils.lerp(0, 0.55, k / 0.3);
    else if (k < 0.62) curl = THREE.MathUtils.lerp(0.55, -0.8, (k - 0.3) / 0.32);
    else curl = THREE.MathUtils.lerp(-0.8, 0, Math.min(1, (k - 0.62) / 0.38));
    this.#poseTailSegs(dt, curl, 0.06, 0.15);
    this.#poseNeck(dt, 0.1, 0.05, 0, 0.12);
    this.#poseWings(dt, 0.12);
    dj(this.model.bodyPivot, 0, 0, k < 0.4 ? 0.12 : -0.12, 10, dt);
  }

  #poseChargeRun(dt) {
    this.#poseLegs(dt, 'walk');
    this.#poseNeck(dt, 0.38, 0.1, 0.02, 0.18);
    this.#poseTailSegs(dt, 0, -0.08, 0.9);
    this.#poseWings(dt, 0.6);
    dj(this.model.bodyPivot, 0.1, 0, 0, 8, dt);
  }

  #poseBreath(k, dt, player) {
    this.#poseLegs(dt, 'stand');
    // Apunta la cabeza al cazador durante la exhalación.
    const P = this.model.parts;
    const mouth = this.getMouthPos(_v1);
    const dy = (player.pos.y + 1.2) - mouth.y;
    const dxz = Math.hypot(player.pos.x - mouth.x, player.pos.z - mouth.z);
    const pitch = THREE.MathUtils.clamp(-Math.atan2(dy, Math.max(0.5, dxz)), -0.7, 0.25);
    const n1x = k < 0.15 ? THREE.MathUtils.lerp(-0.7, pitch, k / 0.15) : pitch;
    this.#poseNeck(dt, n1x, -0.1, 0.02, 0.62);
    this.#poseTailSegs(dt, 0, 0.12, 0.5);
    this.#poseWings(dt, 0.55);
    dj(this.model.bodyPivot, -0.04, 0, 0, 8, dt);
  }

  #poseExhausted(dt) {
    this.#poseLegs(dt, 'crouch');
    this.#poseNeck(dt, 0.52, 0.18, 0.12, 0.28);
    this.#poseTailSegs(dt, 0, -0.12, 0.15);
    this.#poseWings(dt, 0);
    dj(this.model.bodyPivot, 0.06, 0, 0, 6, dt);
  }

  #poseStaggered(dt) {
    this.#poseLegs(dt, 'crouch');
    this.#poseNeck(dt, 0.35, 0.2, 0.2, 0.4);
    this.#poseTailSegs(dt, Math.sin(this.tState * 2.5) * 0.3, -0.05, 0.2);
    this.#poseWings(dt, 0.1);
    dj(this.model.bodyPivot, 0.05, 0, Math.sin(this.tState * 3.2) * 0.13, 7, dt);
  }

  #animDeath(dt) {
    const t = this.tState;
    this.deadSink = Math.min(1, t / 1.6) * 0.55;
    this.#poseLegs(dt, 'dead');
    this.#poseNeck(dt, 0.3, 0.25, 0.1, 0.5);
    this.#poseTailSegs(dt, 0, -0.1, 0.1);
    this.#poseWings(dt, 0);
    this.model.bodyPivot.rotation.z = THREE.MathUtils.damp(this.model.bodyPivot.rotation.z, 1.35, 3, dt);
    if (t > 1.6 && !this.carvable) {
      this.carvable = true;
      this.world.spawnBurst('dust', this.pos.clone().setY(this.pos.y + 1), { count: 16, spread: 2.4 });
    }
    // Brasas que se escapan del cuerpo caído.
    if (Math.random() < dt * 2.5 && this.tGlobal % 1 < 0.5) {
      this.world.spawnBurst('ember', this.pos.clone().setY(this.pos.y + 1.2), { count: 2, spread: 2.6 });
    }
  }

  #animCaptured(dt) {
    this.#poseLegs(dt, 'crouch');
    this.#poseNeck(dt, 0.25, 0.15, 0.05, 0.2);
    this.#poseTailSegs(dt, 0, 0, 0.1);
    this.#poseWings(dt, 0);
    this.model.setCrackGlow(2.2 + Math.sin(this.tState * 9) * 0.6);
    dj(this.model.bodyPivot, 0.05, 0, Math.sin(this.tState * 14) * 0.02, 8, dt);
  }
}
