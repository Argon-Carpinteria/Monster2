// ============================================================================
// Caza del Éter: Umbral de Ceniza — main.js
// Orquestador: ciclo de misión (rastreo → caza → recolección), gestor de
// entrada unificado (teclado+ratón con pointer lock y táctil), cámara,
// hitstop, interacciones contextuales (huellas, despiece, forja, trampa) y
// el bucle principal requestAnimationFrame.
// ============================================================================

import * as THREE from 'three';
import { Engine, ChaseCamera, Sfx } from './game/engine.js';
import { World, CAMP_POS } from './game/world.js';
import { Monster } from './game/monsterAI.js';
import { Player } from './game/combat.js';
import { UI } from './game/ui.js';
import { Storage, ITEMS, WEAPON_TIERS, ARMOR_TIERS } from './game/storage.js';

const MISSION_TIME = 900;   // 15:00
const TRACKS_NEEDED = 3;
const CARVES_MAX = 3;
const MONSTER_SPAWN = new THREE.Vector3(-26, 0, 22);

class Game {
  constructor() {
    this.canvas = document.getElementById('game-canvas');

    // Guardado + ajustes.
    this.profile = Storage.load();
    const settings = this.profile.settings;

    // Núcleo técnico.
    this.engine = new Engine(this.canvas, settings.quality);
    this.world = new World(this.engine.scene, settings.quality);
    this.sfx = new Sfx();
    this.sfx.enabled = settings.sfx;

    this.chase = new ChaseCamera(this.engine.camera, {
      getHeight: (x, z) => this.world.heightAt(x, z),
      getColliders: () => this.world.getCameraColliders(),
    });
    this.chase.sensitivity = settings.sensitivity;
    this.chase.shakeEnabled = settings.shake;

    // Interfaz.
    this.ui = new UI({
      onStart: () => this.startMission(),
      onRestart: () => this.startMission(),
      onToTitle: () => this.toTitle(),
      onApplySettings: (patch) => this.applySettings(patch),
      onForge: (kind, level) => this.forge(kind, level),
      onForgeClose: () => {
        if (this.state === 'done' && this.lastEnd) {
          this.ui.showEnd(this.lastEnd.result, this.lastEnd.rewards);
        }
      },
      onUiClick: () => this.sfx.play('ui'),
    });
    this.ui.attachCamera(this.engine.camera);

    // Jugador y monstruo.
    this.player = new Player({ world: this.world, ui: this.ui, sfx: this.sfx, storage: Storage });
    this.player.setWeaponLevel(this.profile.weaponLevel);
    this.player.setArmorLevel(this.profile.armorLevel);
    this.player.reset(new THREE.Vector3(CAMP_POS.x, 0, CAMP_POS.z + 3));

    this.monster = new Monster({
      world: this.world,
      sfx: this.sfx,
      onEvent: (type, data) => this.onMonsterEvent(type, data),
      spawnPos: MONSTER_SPAWN,
    });

    // Estado de misión.
    this.state = 'title';   // title | tracking | hunt | carve | done | failed
    this.timer = MISSION_TIME;
    this.tracksDone = 0;
    this.carves = 0;
    this.revealed = false;
    this.missionRewards = [];
    this.hitstopT = 0;
    this.lockOn = false;
    this.faintT = 0;
    this.lastEnd = null;
    this.titleAngle = 2.6;
    this.lastTelegraphToast = -10;
    this.elapsed = 0;

    // Modo arena para pruebas (?cheat=arena): sin rastreo, monstruo cerca.
    this.cheat = new URLSearchParams(location.search).get('cheat');

    this.#bindInput();
    this.#bindTouch();

    // Asa de depuración/pruebas (inspección desde consola: window.__game).
    window.__game = this;

    this.ui.showTitle();
    document.getElementById('boot').classList.add('hidden');

    this._raf = (t) => {
      this.frame(t);
      requestAnimationFrame(this._raf);
    };
    requestAnimationFrame(this._raf);
  }

  // =========================================================================
  // Entrada: teclado + ratón (con pointer lock) y fusión táctil.
  // =========================================================================
  #bindInput() {
    this.keys = {};
    this.pressed = {};            // pulsaciones de un frame
    this.touchMove = null;        // {x, y} del joystick, -1..1
    this.touchSprintT = 0;
    this.shiftHold = null;        // {t} tap=dodge, hold=sprint
    this.guardHold = null;        // {t} tap=heavy, hold=guard (RMB/E)
    this.dragLook = false;
    this.lastMouse = null;

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.sfx.unlock();
      this.keys[e.code] = true;
      switch (e.code) {
        case 'Space':
          e.preventDefault();
          this.pressed.light = true;
          break;
        case 'KeyE':
          if (this.guardHold == null) this.guardHold = { t: 0 };
          break;
        case 'KeyQ': this.pressed.lock = true; break;
        case 'KeyR': this.pressed.heal = true; break;
        case 'KeyT': this.pressed.sharpen = true; break;
        case 'KeyF': this.pressed.interact = true; break;
        case 'Escape': case 'KeyP': this.pressed.pause = true; break;
      }
    });
    window.addEventListener('keyup', (e) => {
      this.keys[e.code] = false;
      if (e.code === 'KeyE' && this.guardHold) {
        if (this.guardHold.t < 0.2) this.pressed.heavy = true;
        this.guardHold = null;
      }
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        if (this.shiftHold && this.shiftHold.t < 0.2) this.pressed.dodge = true;
        this.shiftHold = null;
      }
    });
    window.addEventListener('blur', () => { this.keys = {}; this.dragLook = false; });

    // Ratón.
    this.canvas.addEventListener('mousedown', (e) => {
      this.sfx.unlock();
      if (this.ui.menuOpen) return;
      if (this.state === 'title') return;
      // Pointer lock en escritorio para mirar con el ratón.
      if (document.pointerLockElement !== this.canvas && e.button === 0) {
        this.canvas.requestPointerLock && this.canvas.requestPointerLock();
      }
      if (e.button === 0) this.pressed.light = true;
      if (e.button === 2) {
        if (this.guardHold == null) this.guardHold = { t: 0 };
      }
      this.dragLook = e.button === 1 || (e.button === 0 && document.pointerLockElement !== this.canvas);
      this.lastMouse = { x: e.clientX, y: e.clientY };
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 2 && this.guardHold) {
        if (this.guardHold.t < 0.2) this.pressed.heavy = true;
        this.guardHold = null;
      }
      this.dragLook = false;
      this.lastMouse = null;
    });
    window.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === this.canvas) {
        this.chase.rotate(e.movementX, e.movementY);
      } else if (this.dragLook && this.lastMouse) {
        this.chase.rotate(e.clientX - this.lastMouse.x, e.clientY - this.lastMouse.y);
        this.lastMouse = { x: e.clientX, y: e.clientY };
      }
    });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('wheel', (e) => {
      if (this.ui.menuOpen) return;
      this.chase.zoom(e.deltaY * 0.0016);
    }, { passive: true });

    // Al perder el pointer lock (Esc del navegador) no hacemos nada:
    // la cámara sigue con arrastre y Esc abre la pausa por sí mismo.
  }

  #bindTouch() {
    this.ui.touchHandlers.move = (x, y) => {
      this.touchMove = { x, y };
    };
    this.ui.touchHandlers.look = (dx, dy) => {
      this.chase.rotate(dx * 1.7, dy * 1.7);
    };
    this.ui.touchHandlers.button = (name, down) => {
      this.sfx.unlock();
      if (!down) {
        if (name === 'heavy' && this.guardHold) {
          if (this.guardHold.t < 0.2) this.pressed.heavy = true;
          this.guardHold = null;
        }
        return;
      }
      switch (name) {
        case 'light': this.pressed.light = true; break;
        case 'dodge': this.pressed.dodge = true; break;
        case 'potion': this.pressed.heal = true; break;
        case 'sharpen': this.pressed.sharpen = true; break;
        case 'interact': this.pressed.interact = true; break;
        case 'lock': this.pressed.lock = true; break;
        case 'heavy': this.guardHold = { t: 0 }; break;
      }
    };
  }

  // Construye el estado de entrada de este frame.
  #buildInput(dt) {
    const k = this.keys;
    let mx = (k['KeyD'] ? 1 : 0) - (k['KeyA'] ? 1 : 0);
    let mz = (k['KeyW'] ? 1 : 0) - (k['KeyS'] ? 1 : 0);
    if (this.touchMove) {
      mx = this.touchMove.x;
      mz = -this.touchMove.y;
    }
    const moveWorld = new THREE.Vector3();
    if (mx || mz) {
      const cy = this.chase.yaw;
      const fx = Math.sin(cy), fz = Math.cos(cy);
      const rx = Math.cos(cy), rz = -Math.sin(cy);
      moveWorld.set(fx * mz + rx * mx, 0, fz * mz + rz * mx);
      if (moveWorld.lengthSq() > 1) moveWorld.normalize();
    }

    // Shift: tap = esquiva, mantener = esprintar.
    let sprint = false;
    if (k['ShiftLeft'] || k['ShiftRight']) {
      if (!this.shiftHold) this.shiftHold = { t: 0 };
      this.shiftHold.t += dt;
      sprint = this.shiftHold.t >= 0.2;
    }
    // Táctil: empujar el joystick al máximo 0.3 s = esprintar.
    if (this.touchMove) {
      const mag = Math.hypot(this.touchMove.x, this.touchMove.y);
      if (mag > 0.9) {
        this.touchSprintT += dt;
        sprint = this.touchSprintT > 0.3;
      } else {
        this.touchSprintT = 0;
      }
    }

    // RMB/E: tap = golpe pesado, mantener = guardia.
    let guard = false;
    if (this.guardHold) {
      this.guardHold.t += dt;
      guard = this.guardHold.t >= 0.2;
    }

    const input = {
      moveWorld,
      sprint,
      guard,
      lock: this.lockOn,
      light: this.pressed.light || false,
      heavy: this.pressed.heavy || false,
      dodge: this.pressed.dodge || false,
      heal: this.pressed.heal || false,
      sharpen: this.pressed.sharpen || false,
      interact: this.pressed.interact || false,
    };

    // Q: alternar bloqueo de cámara.
    if (this.pressed.lock) this.lockOn = !this.lockOn;

    // Consumir pulsaciones pendientes.
    this.pressed = {};

    // Acciones del jugador.
    if (input.heavy) this.player.tryHeavy();
    else if (input.light) this.player.tryLight();
    if (input.dodge) this.player.tryDodge(input.moveWorld);
    if (input.heal) this.player.tryHeal();
    if (input.sharpen) this.player.trySharpen();

    return input;
  }

  // =========================================================================
  // Ciclo de misión.
  // =========================================================================
  startMission() {
    this.player.reset(new THREE.Vector3(CAMP_POS.x, 0, CAMP_POS.z + 3));
    this.player.setWeaponLevel(this.profile.weaponLevel);
    this.player.setArmorLevel(this.profile.armorLevel);
    this.monster.reset(MONSTER_SPAWN);
    this.world.clearTracks();
    this.world.removeTrap();

    this.timer = MISSION_TIME;
    this.tracksDone = 0;
    this.carves = 0;
    this.revealed = false;
    this.missionRewards = [];
    this.lockOn = false;
    this.hitstopT = 0;
    this.lastEnd = null;
    this.elapsed = 0;

    if (this.cheat === 'arena') {
      // Modo pruebas: combate directo sin rastreo y materiales generosos.
      const p = this.player.pos;
      this.monster.reset(new THREE.Vector3(p.x, 0, p.z + 26));
      this.state = 'hunt';
      this.ui.banner('Modo arena', 'El Ignisaurio te espera');
      for (const id in ITEMS) Storage.addMaterial(id, 30);
    } else {
      this.world.spawnTracks(5, CAMP_POS.clone(), MONSTER_SPAWN.clone());
      this.state = 'tracking';
      this.ui.banner('Valle de Brasa', 'Sigue las huellas de Éter');
    }
    this.ui.hideEnd();
    this.ui.menuOpen = false;
    document.getElementById('title-screen').classList.remove('show');
    document.getElementById('forge-screen').classList.remove('show');
    this.ui.el.hud.classList.add('visible');
    this.objective = this.state === 'tracking'
      ? 'Sigue las huellas de Éter (0/3)'
      : 'Abate o captura al Ignisaurio';
    this.sfx.play('chime');
  }

  toTitle() {
    this.state = 'title';
    this.world.clearTracks();
    this.world.removeTrap();
    this.player.reset(new THREE.Vector3(CAMP_POS.x, 0, CAMP_POS.z + 3));
    this.monster.reset(MONSTER_SPAWN);
    this.ui.hideEnd();
    document.getElementById('forge-screen').classList.remove('show');
    this.ui.showTitle();
  }

  failMission(reason) {
    if (this.state === 'done' || this.state === 'failed') return;
    this.state = 'failed';
    this.lastEnd = { result: 'failed', rewards: [] };
    Storage.addRecord('fallido', this.elapsed);
    this.sfx.play('fail');
    this.ui.showEnd('failed', []);
  }

  missionComplete(result) {
    if (this.state === 'done') return;
    this.state = 'done';
    this.lastEnd = { result, rewards: this.missionRewards.slice() };
    Storage.addRecord(result, MISSION_TIME - this.timer);
    this.sfx.play(result === 'captured' ? 'capture' : 'chime');
    this.ui.showEnd(result, this.missionRewards);
    this.ui.el.hud.classList.remove('visible');
  }

  #awardLoot(loot) {
    Storage.addMaterials(loot);
    for (const l of loot) {
      this.missionRewards.push(l);
      this.ui.toast(`+${l.qty} ${ITEMS[l.id] ? ITEMS[l.id].name : l.id}`, 'loot');
    }
  }

  // Eventos emitidos por la IA del monstruo.
  onMonsterEvent(type, data) {
    switch (type) {
      case 'detect':
        if (this.state === 'tracking' || this.state === 'title') {
          this.state = 'hunt';
          this.objective = 'Abate o captura al Ignisaurio';
          this.ui.banner('¡El Ignisaurio te ha visto!', 'Lee sus ataques y golpea con intención', 'warn');
        }
        break;
      case 'roar':
        this.chase.addTrauma(0.55);
        break;
      case 'enraged':
        this.ui.banner('¡El Ignisaurio se ha enfurecido!', 'Ataca más rápido y escupe brasas', 'warn');
        this.chase.addTrauma(0.4);
        break;
      case 'telegraph':
        if (this.elapsed - this.lastTelegraphToast > 1.4) {
          this.lastTelegraphToast = this.elapsed;
          this.ui.toast(`Se prepara: ${data}`, 'warn');
        }
        break;
      case 'defeated':
        this.state = 'carve';
        this.objective = 'Recolecta del cuerpo (0/3)';
        this.ui.banner('¡Ignisaurio abatido!', 'Recolecta sus materiales');
        this.ui.el.hud.classList.add('visible');
        break;
      case 'captured':
        this.#awardLoot(this.monster.captureLoot());
        this.missionComplete('captured');
        break;
    }
  }

  // =========================================================================
  // Interacciones contextuales (tecla F / botón táctil).
  // =========================================================================
  #updateInteractions(input) {
    let prompt = null;
    let action = null;

    const p = this.player.pos;
    const dMonster = p.distanceTo(this.monster.pos);

    if (this.state === 'carve' && this.monster.carvable && this.carves < CARVES_MAX && dMonster < 5) {
      prompt = `${this.isTouch ? 'CORTAR' : 'F'} · Despiece (${this.carves}/${CARVES_MAX})`;
      action = () => {
        const ok = this.player.startCarve(() => {
          this.#awardLoot(this.monster.carveLoot());
          this.carves++;
          this.objective = `Recolecta del cuerpo (${this.carves}/${CARVES_MAX})`;
          this.sfx.play('hit');
          if (this.carves >= CARVES_MAX) {
            setTimeout(() => this.missionComplete('slain'), 600);
          }
        });
        if (!ok) this.ui.toast('Termina lo que haces primero', 'info');
      };
    } else if (this.state === 'hunt' && this.monster.limp && !this.monster.captured &&
               this.player.traps > 0 && dMonster < 10) {
      prompt = `${this.isTouch ? 'USAR' : 'F'} · Colocar trampa de choque`;
      action = () => {
        const ok = this.player.startTrapPlace(() => {
          const f = new THREE.Vector3(Math.sin(this.player.yaw), 0, Math.cos(this.player.yaw));
          const pos = this.player.pos.clone().addScaledVector(f, 1.6);
          this.world.placeTrap(pos);
          this.player.traps--;
          this.ui.toast('Trampa colocada: atrae al monstruo debilitado', 'info');
        });
        if (!ok) this.ui.toast('Termina lo que haces primero', 'info');
      };
    } else if (this.state === 'tracking') {
      const track = this.world.nearestActiveTrack(p, 3.0);
      if (track) {
        prompt = `${this.isTouch ? 'USAR' : 'F'} · Examinar huella de Éter`;
        action = () => {
          const ok = this.player.startTrackInspect(() => {
            this.world.inspectTrack(track);
            this.tracksDone++;
            this.sfx.play('track');
            this.ui.toast(`Huella examinada (${this.tracksDone}/${TRACKS_NEEDED})`, 'info');
            this.objective = `Sigue las huellas de Éter (${this.tracksDone}/${TRACKS_NEEDED})`;
            if (this.tracksDone >= TRACKS_NEEDED) {
              this.revealed = true;
              this.ui.banner('Rastro completado', 'Las luces guía señalan al norte');
              this.world.guideTo(this.monster.pos.clone().setY(this.monster.pos.y + 2), 8);
              this.objective = 'Localiza al Ignisaurio de Ceniza';
            }
          });
          if (!ok) this.ui.toast('Termina lo que haces primero', 'info');
        };
      }
    }

    // Caja de suministros del campamento: forja.
    const dBox = p.distanceTo(this.world.campBoxWorld);
    if (!prompt && dBox < 2.6) {
      prompt = `${this.isTouch ? 'USAR' : 'F'} · Campamento: forja`;
      action = () => this.ui.openForge();
    }

    this.ui.setPrompt(prompt);
    if (prompt && input.interact && action) action();
  }

  get isTouch() {
    return document.body.classList.contains('touch');
  }

  // =========================================================================
  // Forja y ajustes.
  // =========================================================================
  forge(kind, level) {
    if (kind === 'weapon') {
      if (!Storage.craftWeapon(level)) return;
      this.profile.weaponLevel = level;
      this.player.setWeaponLevel(level);
      this.ui.toast(`Forjada: ${WEAPON_TIERS[level - 1].name}`, 'loot');
    } else {
      if (!Storage.craftArmor(level)) return;
      this.profile.armorLevel = level;
      this.player.setArmorLevel(level);
      this.ui.toast(`Forjada: ${ARMOR_TIERS[level - 1].name}`, 'loot');
    }
    this.sfx.play('forge');
    this.ui.refreshForge();
  }

  applySettings(patch) {
    const s = this.profile.settings;
    Object.assign(s, patch);
    Storage.save();
    if (patch.quality !== undefined) {
      this.engine.setQuality(patch.quality);
      this.world.setQuality(patch.quality);
    }
    if (patch.sensitivity !== undefined) this.chase.sensitivity = patch.sensitivity;
    if (patch.shake !== undefined) this.chase.shakeEnabled = patch.shake;
    if (patch.sfx !== undefined) this.sfx.enabled = patch.sfx;
  }

  // =========================================================================
  // HUD y brújula.
  // =========================================================================
  #hudState() {
    const m = this.monster;
    const engaged = this.state === 'hunt' || this.state === 'carve' ||
      (this.state === 'tracking' && (this.revealed || m.state !== 'PATROL'));
    let lockScreen = null;
    if (this.lockOn && !m.dead && !m.captured && this.state !== 'title') {
      const v = m.getHeadPos(new THREE.Vector3()).project(this.engine.camera);
      if (v.z < 1) {
        lockScreen = {
          x: (v.x * 0.5 + 0.5) * window.innerWidth,
          y: (-v.y * 0.5 + 0.5) * window.innerHeight,
        };
      }
    }
    const markers = [];
    const p = this.player.pos;
    const addM = (pos, kind, label) => markers.push({
      bearing: Math.atan2(pos.x - p.x, pos.z - p.z), kind, label,
    });
    if (this.state === 'tracking') {
      const t = this.world.nearestActiveTrack(p, 999);
      if (t) addM(t.pos, 'track', '◆');
      if (this.revealed && !m.dead) addM(m.pos, 'monster', '●');
    } else if (this.state === 'hunt') {
      addM(m.pos, 'monster', '●');
    } else if (this.state === 'carve') {
      addM(m.pos, 'carve', '◆');
    }
    if (this.state !== 'title') addM(CAMP_POS, 'camp', '⌂');

    return {
      player: {
        hp: this.player.hp, maxHp: this.player.maxHp,
        stamina: this.player.stamina, maxStam: this.player.maxStam,
        stamExhausted: this.player.stamExhausted,
        sharpness: this.player.sharpness,
        sharpName: this.player.sharpTier.name,
        potions: this.player.potions, traps: this.player.traps,
        faints: this.player.faints, maxFaints: this.player.maxFaints,
      },
      monster: {
        engaged,
        name: m.name,
        hpFrac: m.hp / m.maxHp,
        statusLabel: m.statusLabel(),
        enraged: m.raged,
        limping: m.limp,
      },
      timer: (this.state === 'tracking' || this.state === 'hunt') ? this.timer : null,
      objective: this.objective || '',
      headingRad: this.chase.yaw,
      lockScreen,
      markers,
    };
  }

  // =========================================================================
  // Bucle principal.
  // =========================================================================
  frame(t) {
    const dtRaw = this.engine.frameDelta();
    this.elapsed += dtRaw;

    // Hitstop: el mundo se congela un instante, la cámara sigue viva.
    let dt = dtRaw;
    if (this.hitstopT > 0) {
      this.hitstopT -= dtRaw;
      dt = dtRaw * 0.08;
    }

    // Esc/P: abrir o cerrar la pausa (antes de consumir pulsaciones).
    if (this.pressed.pause && this.state !== 'title') {
      this.pressed = {};
      const pauseOpen = document.getElementById('pause-screen').classList.contains('show');
      if (pauseOpen) this.ui.closePause();
      else if (!this.ui.menuOpen) this.ui.openPause(this.profile.settings);
    }

    // Pausa / menús abiertos: congelar la partida pero seguir renderizando.
    const playing = this.state !== 'title' && !this.ui.menuOpen;

    if (this.state === 'title') {
      // Cámara orbital lenta sobre el campamento.
      this.titleAngle += dtRaw * 0.1;
      const r = 9.5;
      const cx = CAMP_POS.x + Math.cos(this.titleAngle) * r;
      const cz = CAMP_POS.z + Math.sin(this.titleAngle) * r;
      const cy = this.world.heightAt(cx, cz) + 4.2;
      this.engine.camera.position.set(cx, cy, cz);
      this.engine.camera.lookAt(CAMP_POS.x, this.world.heightAt(CAMP_POS.x, CAMP_POS.z) + 1.6, CAMP_POS.z);
      this.world.update(dtRaw, { playerPos: this.player.pos });
      this.player.update(dtRaw, { moveWorld: new THREE.Vector3(), sprint: false, guard: false, lock: false }, this.monster);
      this.monster.update(dtRaw, this.player);
      this.engine.trackShadows(this.player.pos);
      this.engine.render();
      return;
    }

    if (playing) {
      const input = this.#buildInput(dtRaw);

      this.player.update(dt, input, this.monster);
      this.monster.update(dt, this.player);

      // Efectos diferidos del jugador (hitstop, sacudida).
      for (const fx of this.player.fxQueue) {
        if (fx.type === 'hitstop') this.hitstopT = Math.max(this.hitstopT, fx.t);
        else if (fx.type === 'trauma') this.chase.addTrauma(fx.x);
      }
      this.player.fxQueue.length = 0;

      // Cámara: hombro derecho, con bloqueo de objetivo y zoom dinámico.
      const lockPos = (this.lockOn && !this.monster.dead && !this.monster.captured)
        ? this.monster.getHeadPos(new THREE.Vector3()) : null;
      this.chase.update(dtRaw, this.player.pos, { lockPos, zoomK: this.player.attackZoomK });
      this.engine.trackShadows(this.player.pos);

      // Interacciones.
      this.#updateInteractions(input);

      // Temporizador de misión.
      if (this.state === 'tracking' || this.state === 'hunt') {
        this.timer -= dt;
        if (this.timer <= 0) {
          this.timer = 0;
          this.failMission('time');
        }
      }

      // Desmayos y reaparición.
      if (this.player.fainted) {
        this.faintT += dtRaw;
        if (this.faintT > 2.6) {
          this.faintT = 0;
          if (this.player.faints >= this.player.maxFaints) {
            this.failMission('faint');
          } else {
            this.player.respawn();
            this.ui.banner('Has caído…', 'Regresas al campamento', 'warn');
          }
        }
      }

      this.world.update(dt, { playerPos: this.player.pos });
    }

    this.ui.updateHUD(this.#hudState(), dtRaw);
    this.engine.render();
  }
}


// Arranque: el preflight de index.html ya comprobó el CDN.
const boot = () => {
  try {
    new Game();
  } catch (err) {
    console.error(err);
    const el = document.getElementById('boot-error');
    if (el) {
      el.textContent = 'Error al iniciar el juego: ' + err.message;
      el.classList.add('show');
    }
    document.getElementById('boot').classList.remove('hidden');
  }
};
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
