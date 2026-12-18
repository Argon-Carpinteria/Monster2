// ============================================================================
// Caza del Éter: Umbral de Ceniza — ui.js
// HUD (vida/stamina/filo/objetivo/temporizador/brújula), placa del monstruo,
// números de daño flotantes, registro de botín, banners, controles táctiles
// y menús: título, pausa, campamento/forja y fin de misión.
// ============================================================================

import { WEAPON_TIERS, ARMOR_TIERS, ITEMS, Storage } from './storage.js';

const $ = (id) => document.getElementById(id);
const TAU = Math.PI * 2;

function wrapAngle(a) {
  a = (a + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}

export class UI {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.camera = null;
    this.menuOpen = false;
    this.hudAcc = 0;
    this._toastCount = 0;

    // Caché de elementos.
    this.el = {
      hud: $('hud'), objective: $('objective'), timer: $('timer'),
      compassInner: $('compass-inner'),
      monsterPlate: $('monster-plate'), monsterName: $('monster-name'),
      monsterState: $('monster-state'), monsterHp: $('monster-hp-fill'),
      hp: $('hp-fill'), stam: $('stam-fill'), sharp: $('sharp-fill'),
      sharpName: $('sharp-name'), potions: $('potion-count'), traps: $('trap-count'),
      faintPips: $('faint-pips'),
      lootLog: $('loot-log'), prompt: $('interact-prompt'),
      reticle: $('lock-reticle'), dmgLayer: $('dmg-layer'),
      banner: $('banner'), bannerTitle: $('banner-title'), bannerSub: $('banner-sub'),
      hitFlash: $('hit-flash'), vignette: $('vignette'), lowHp: $('low-hp'),
      title: $('title-screen'), titleRecords: $('title-records'),
      pause: $('pause-screen'), forge: $('forge-screen'), end: $('end-screen'),
      forgeBody: $('forge-body'), touch: $('touch-ui'),
    };

    this.#buildCompassTicks();
    this.#bindMenus();
    this.#bindTouch();

    // Números de daño: pool de divs reutilizables.
    this.dmgPool = [];
    for (let i = 0; i < 24; i++) {
      const d = document.createElement('div');
      d.className = 'dmg-num';
      d.style.display = 'none';
      this.el.dmgLayer.appendChild(d);
      this.dmgPool.push({ el: d, life: 0 });
    }

    // Proyección de vectores temporales.
    this._v3 = null;
  }

  attachCamera(camera) {
    this.camera = camera;
  }

  // --- brújula ------------------------------------------------------------------
  #buildCompassTicks() {
    this.compassTicks = [];
    const labels = [['N', 0], ['NE', Math.PI / 4], ['E', Math.PI / 2], ['SE', Math.PI * 0.75],
      ['S', Math.PI], ['SO', -Math.PI * 0.75], ['O', -Math.PI / 2], ['NO', -Math.PI / 4]];
    for (const [label, ang] of labels) {
      const t = document.createElement('div');
      t.className = 'compass-tick' + (label.length === 1 ? ' cardinal' : '');
      t.textContent = label;
      this.el.compassInner.appendChild(t);
      this.compassTicks.push({ el: t, ang });
    }
  }

  #placeOnStrip(el, rel) {
    const WINDOW = 1.15; // ±radianes visibles
    const clamped = THREEMathClamp(rel, -WINDOW, WINDOW);
    el.style.left = `${50 + (clamped / WINDOW) * 50}%`;
    const atEdge = Math.abs(rel) > WINDOW;
    el.classList.toggle('edge', atEdge);
    el.style.opacity = atEdge ? 0.45 : 1;
  }

  // --- HUD -------------------------------------------------------------------------
  updateHUD(state, dt) {
    const p = state.player;
    // Barras: cada frame (barato con transform).
    this.el.hp.style.transform = `scaleX(${Math.max(0, p.hp / p.maxHp)})`;
    this.el.stam.style.transform = `scaleX(${Math.max(0, p.stamina / p.maxStam)})`;
    this.el.stam.classList.toggle('exhausted', p.stamExhausted);
    this.el.sharp.style.transform = `scaleX(${Math.max(0.001, p.sharpness)})`;

    // Retícula de bloqueo de objetivo.
    if (state.lockScreen) {
      this.el.reticle.style.display = 'block';
      this.el.reticle.style.left = `${state.lockScreen.x}px`;
      this.el.reticle.style.top = `${state.lockScreen.y}px`;
    } else {
      this.el.reticle.style.display = 'none';
    }

    // Vida baja: pulso de viñeta.
    this.el.lowHp.classList.toggle('active', p.hp > 0 && p.hp < p.maxHp * 0.3);

    // Textos: limitados a ~8 Hz.
    this.hudAcc += dt || 0;
    if (this.hudAcc > 0.12) {
      this.hudAcc = 0;
      this.el.objective.textContent = state.objective || '';
      const m = state.monster;
      this.el.monsterPlate.classList.toggle('visible', !!m.engaged);
      if (m.engaged) {
        this.el.monsterName.textContent = m.name;
        this.el.monsterState.textContent = m.statusLabel;
        this.el.monsterState.className = 'state ' + (m.enraged ? 'enraged' : m.limping ? 'limp' : '');
      }
      this.el.monsterHp.style.transform = `scaleX(${Math.max(0, m.hpFrac)})`;
      this.el.sharpName.textContent = p.sharpName;
      this.el.potions.textContent = String(p.potions);
      this.el.traps.textContent = String(p.traps);

      // Marcas de desmayos.
      if (this._faintPips !== p.faints) {
        this._faintPips = p.faints;
        this.el.faintPips.innerHTML = '';
        for (let i = 0; i < p.maxFaints; i++) {
          const pip = document.createElement('span');
          pip.className = 'pip' + (i < p.faints ? ' used' : '');
          this.el.faintPips.appendChild(pip);
        }
      }

      // Temporizador.
      if (state.timer != null) {
        const t = Math.max(0, Math.ceil(state.timer));
        const mm = String(Math.floor(t / 60)).padStart(2, '0');
        const ss = String(t % 60).padStart(2, '0');
        this.el.timer.textContent = `${mm}:${ss}`;
        this.el.timer.classList.toggle('urgent', t < 120);
      } else {
        this.el.timer.textContent = '--:--';
      }

      // Brújula: puntos cardinales + marcadores de objetivo.
      const heading = state.headingRad;
      for (const t of this.compassTicks) {
        this.#placeOnStrip(t.el, wrapAngle(t.ang - heading));
      }
      // Los marcadores se regeneran (barato: <= 3).
      for (const old of this.el.compassInner.querySelectorAll('.compass-marker')) old.remove();
      for (const mk of (state.markers || [])) {
        const d = document.createElement('div');
        d.className = `compass-marker ${mk.kind}`;
        d.textContent = mk.label;
        this.el.compassInner.appendChild(d);
        this.#placeOnStrip(d, wrapAngle(mk.bearing - heading));
      }
    }

    // Números de daño envejecen.
    for (const n of this.dmgPool) {
      if (n.life > 0) {
        n.life -= dt || 0;
        if (n.life <= 0) { n.el.style.display = 'none'; }
      }
    }
  }

  // --- números de daño -------------------------------------------------------------
  damageNumber(worldPos, text, kind = 'hit') {
    if (!this.camera) return;
    const v = worldPos.clone().project(this.camera);
    if (v.z > 1) return;
    const x = (v.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-v.y * 0.5 + 0.5) * window.innerHeight;
    const n = this.dmgPool.find(d => d.life <= 0) || this.dmgPool[0];
    n.life = 0.9;
    n.el.className = `dmg-num ${kind}`;
    n.el.textContent = text;
    n.el.style.display = 'block';
    n.el.style.left = `${x + (Math.random() - 0.5) * 30}px`;
    n.el.style.top = `${y - 10}px`;
  }

  // --- avisos ------------------------------------------------------------------
  toast(msg, kind = 'info') {
    const d = document.createElement('div');
    d.className = `toast ${kind}`;
    d.textContent = msg;
    this.el.lootLog.appendChild(d);
    while (this.el.lootLog.children.length > 5) {
      this.el.lootLog.removeChild(this.el.lootLog.firstChild);
    }
    setTimeout(() => { d.classList.add('out'); }, 2800);
    setTimeout(() => { d.remove(); }, 3400);
  }

  banner(title, sub = '', tone = 'ember') {
    this.el.bannerTitle.textContent = title;
    this.el.bannerSub.textContent = sub;
    this.el.banner.className = `banner show ${tone}`;
    clearTimeout(this._bannerT);
    this._bannerT = setTimeout(() => { this.el.banner.classList.remove('show'); }, 2600);
  }

  hitFlash() {
    this.el.hitFlash.classList.remove('go');
    void this.el.hitFlash.offsetWidth; // reinicia la animación
    this.el.hitFlash.classList.add('go');
  }

  setPrompt(text) {
    if (text) {
      this.el.prompt.textContent = text;
      this.el.prompt.classList.add('show');
    } else {
      this.el.prompt.classList.remove('show');
    }
  }

  // --- pantallas y menús ------------------------------------------------------------
  #bindMenus() {
    $('btn-start').addEventListener('click', () => { this.sfxUi(); this.cb.onStart && this.cb.onStart(); });
    $('btn-resume').addEventListener('click', () => { this.sfxUi(); this.closePause(); });
    $('btn-restart').addEventListener('click', () => { this.sfxUi(); this.closePause(); this.cb.onRestart && this.cb.onRestart(); });
    $('btn-title').addEventListener('click', () => { this.sfxUi(); this.closePause(); this.cb.onToTitle && this.cb.onToTitle(); });
    $('btn-forge-close').addEventListener('click', () => { this.sfxUi(); this.closeForge(); });

    // Ajustes en vivo.
    $('sel-quality').addEventListener('change', (e) => this.#settingsChanged({ quality: e.target.value }));
    $('rng-sens').addEventListener('input', (e) => this.#settingsChanged({ sensitivity: parseFloat(e.target.value) }));
    $('chk-shake').addEventListener('change', (e) => this.#settingsChanged({ shake: e.target.checked }));
    $('chk-sfx').addEventListener('change', (e) => this.#settingsChanged({ sfx: e.target.checked }));

    // Fin de misión.
    $('btn-end-forge').addEventListener('click', () => { this.sfxUi(); this.el.end.classList.remove('show'); this.openForge(); });
    $('btn-end-title').addEventListener('click', () => { this.sfxUi(); this.el.end.classList.remove('show'); this.cb.onToTitle && this.cb.onToTitle(); });
    $('btn-end-retry').addEventListener('click', () => { this.sfxUi(); this.el.end.classList.remove('show'); this.cb.onRestart && this.cb.onRestart(); });

    // Pestañas de la forja.
    this.forgeTab = 'arma';
    document.querySelectorAll('#forge-tabs button').forEach(b => {
      b.addEventListener('click', () => {
        this.sfxUi();
        this.forgeTab = b.dataset.tab;
        document.querySelectorAll('#forge-tabs button').forEach(x => x.classList.toggle('active', x === b));
        this.refreshForge();
      });
    });
  }

  sfxUi() {
    this.cb.onUiClick && this.cb.onUiClick();
  }

  #settingsChanged(patch) {
    this.cb.onApplySettings && this.cb.onApplySettings(patch);
  }

  #syncSettingsControls(settings) {
    $('sel-quality').value = settings.quality;
    $('rng-sens').value = String(settings.sensitivity);
    $('chk-shake').checked = !!settings.shake;
    $('chk-sfx').checked = !!settings.sfx;
  }

  showTitle() {
    this.menuOpen = true;
    this.el.hud.classList.remove('visible');
    this.el.title.classList.add('show');
    const s = Storage.stats();
    const best = s.best != null ? this.fmtTime(s.best) : '—';
    this.el.titleRecords.innerHTML =
      `<div class="rec"><span>Cacerías completadas</span><b>${s.total}</b></div>` +
      `<div class="rec"><span>Capturas</span><b>${s.captured}</b></div>` +
      `<div class="rec"><span>Mejor tiempo</span><b>${best}</b></div>`;
  }

  hideTitle() {
    this.menuOpen = false;
    this.el.title.classList.remove('show');
    this.el.hud.classList.add('visible');
  }

  fmtTime(sec) {
    const t = Math.max(0, Math.round(sec));
    return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  }

  openPause(settings) {
    this.menuOpen = true;
    if (settings) this.#syncSettingsControls(settings);
    this.el.pause.classList.add('show');
  }

  closePause() {
    this.menuOpen = false;
    this.el.pause.classList.remove('show');
  }

  // --- forja / campamento ---------------------------------------------------------
  openForge() {
    this.menuOpen = true;
    this.el.forge.classList.add('show');
    this.refreshForge();
  }

  closeForge() {
    this.menuOpen = false;
    this.el.forge.classList.remove('show');
    this.cb.onForgeClose && this.cb.onForgeClose();
  }

  refreshForge() {
    const profile = Storage.profile;
    const body = this.el.forgeBody;
    body.innerHTML = '';

    if (this.forgeTab === 'materiales') {
      const owned = Object.entries(profile.materials).filter(([, q]) => q > 0);
      if (!owned.length) {
        body.innerHTML = '<p class="forge-empty">Aún no tienes materiales. ¡Sal de cacería!</p>';
        return;
      }
      const grid = document.createElement('div');
      grid.className = 'mat-grid';
      for (const [id, qty] of owned) {
        const it = ITEMS[id];
        const d = document.createElement('div');
        d.className = `mat r${it ? it.rarity : 1}`;
        d.innerHTML = `<b>${it ? it.name : id}</b><span>×${qty}</span><small>${it ? it.desc : ''}</small>`;
        grid.appendChild(d);
      }
      body.appendChild(grid);
      return;
    }

    const isWeapon = this.forgeTab === 'arma';
    const tiers = isWeapon ? WEAPON_TIERS : ARMOR_TIERS;
    const curLevel = isWeapon ? profile.weaponLevel : profile.armorLevel;
    const next = tiers[curLevel]; // siguiente nivel (índice = nivel-1 → siguiente)
    const cur = tiers[curLevel - 1];

    const head = document.createElement('div');
    head.className = 'forge-current';
    head.innerHTML = `<span>Equipado</span><b>${cur.name}</b>` +
      (isWeapon ? `<em>Daño ×${cur.mult.toFixed(2)}</em>` : `<em>Defensa ${Math.round(cur.def * 100)}%</em>`);
    body.appendChild(head);

    if (!next) {
      const max = document.createElement('p');
      max.className = 'forge-max';
      max.textContent = '¡Has alcanzado el nivel máximo de este equipo!';
      body.appendChild(max);
      return;
    }

    const card = document.createElement('div');
    card.className = 'forge-card';
    let costHtml = '<div class="costs">';
    let affordable = true;
    for (const [id, need] of Object.entries(next.cost || {})) {
      const have = profile.materials[id] || 0;
      const ok = have >= need;
      if (!ok) affordable = false;
      costHtml += `<div class="cost ${ok ? 'ok' : 'lack'}">
        <span>${ITEMS[id] ? ITEMS[id].name : id}</span><b>${have}/${need}</b></div>`;
    }
    costHtml += '</div>';
    card.innerHTML =
      `<div class="forge-next"><span>Mejora a</span><b>${next.name}</b>` +
      (isWeapon ? `<em>Daño ×${next.mult.toFixed(2)}</em>` : `<em>Defensa ${Math.round(next.def * 100)}%</em>`) +
      `</div>${costHtml}`;
    const btn = document.createElement('button');
    btn.className = 'btn primary';
    btn.textContent = affordable ? 'Forjar' : 'Materiales insuficientes';
    btn.disabled = !affordable;
    btn.addEventListener('click', () => {
      this.cb.onForge && this.cb.onForge(isWeapon ? 'weapon' : 'armor', curLevel + 1);
    });
    card.appendChild(btn);
    body.appendChild(card);
  }

  // --- fin de misión ----------------------------------------------------------------
  showEnd(result, rewards) {
    this.menuOpen = true;
    this.el.end.classList.add('show');
    const titles = { slain: '¡Cacería completada!', captured: '¡Ignisaurio capturado!', failed: 'Cacería fallida' };
    const subs = {
      slain: 'El Coloso de Falla ha caído. El Gremio registrará tu hazaña.',
      captured: 'Vivo y contenido. Las brasas de Vespera descansan… por ahora.',
      failed: 'El Éter de Ceniza reclama el valle. Vuelve a intentarlo.',
    };
    $('end-title').textContent = titles[result] || '';
    $('end-title').className = result === 'failed' ? 'fail' : 'win';
    $('end-sub').textContent = subs[result] || '';
    const list = $('end-rewards');
    list.innerHTML = '';
    if (rewards && rewards.length) {
      for (const r of rewards) {
        const li = document.createElement('li');
        const it = ITEMS[r.id];
        li.className = `r${it ? it.rarity : 1}`;
        li.innerHTML = `<span>${it ? it.name : r.id}</span><b>×${r.qty}</b>`;
        list.appendChild(li);
      }
    } else {
      list.innerHTML = '<li class="none">Sin recompensas</li>';
    }
    $('btn-end-retry').style.display = result === 'failed' ? 'inline-block' : 'none';
  }

  hideEnd() {
    this.el.end.classList.remove('show');
  }

  // --- controles táctiles ------------------------------------------------------------
  // Se activan solos en pantallas táctiles (iPad / móvil / tablet Android).
  #bindTouch() {
    const isTouch = window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    this.touchHandlers = { move: () => {}, look: () => {}, button: () => {} };
    if (!isTouch) return;
    document.body.classList.add('touch');

    // Bloquear gestos del navegador (zoom por doble toque).
    document.addEventListener('gesturestart', (e) => e.preventDefault());
    document.addEventListener('touchmove', (e) => {
      if (e.target.closest && e.target.closest('#touch-ui')) e.preventDefault();
    }, { passive: false });

    // Joystick de movimiento.
    const joy = $('joystick');
    const knob = $('joystick-knob');
    let joyId = null, joyOrigin = null;
    const R = 52;
    const joyMove = (e) => {
      const t = [...e.touches].find(t => t.identifier === joyId);
      if (!t) return;
      let dx = t.clientX - joyOrigin.x, dy = t.clientY - joyOrigin.y;
      const len = Math.hypot(dx, dy);
      if (len > R) { dx = dx / len * R; dy = dy / len * R; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.touchHandlers.move(dx / R, dy / R);
    };
    joy.addEventListener('touchstart', (e) => {
      e.preventDefault();
      const t = e.changedTouches[0];
      joyId = t.identifier;
      joyOrigin = { x: t.clientX, y: t.clientY };
      joyMove(e);
    }, { passive: false });
    joy.addEventListener('touchmove', (e) => { e.preventDefault(); joyMove(e); }, { passive: false });
    const joyEnd = (e) => {
      if (![...e.changedTouches].some(t => t.identifier === joyId)) return;
      joyId = null;
      knob.style.transform = 'translate(0,0)';
      this.touchHandlers.move(0, 0);
    };
    joy.addEventListener('touchend', joyEnd);
    joy.addEventListener('touchcancel', joyEnd);

    // Zona de cámara (mitad derecha, sin botones).
    const look = $('touch-look');
    let lookId = null, lookLast = null;
    look.addEventListener('touchstart', (e) => {
      e.preventDefault();
      const t = e.changedTouches[0];
      lookId = t.identifier;
      lookLast = { x: t.clientX, y: t.clientY };
    }, { passive: false });
    look.addEventListener('touchmove', (e) => {
      e.preventDefault();
      const t = [...e.touches].find(t => t.identifier === lookId);
      if (!t || !lookLast) return;
      this.touchHandlers.look(t.clientX - lookLast.x, t.clientY - lookLast.y);
      lookLast = { x: t.clientX, y: t.clientY };
    }, { passive: false });
    const lookEnd = (e) => {
      if (![...e.changedTouches].some(t => t.identifier === lookId)) return;
      lookId = null; lookLast = null;
    };
    look.addEventListener('touchend', lookEnd);
    look.addEventListener('touchcancel', lookEnd);

    // Botones de acción.
    document.querySelectorAll('#touch-buttons [data-btn]').forEach(b => {
      const name = b.dataset.btn;
      const down = (e) => { e.preventDefault(); b.classList.add('pressed'); this.touchHandlers.button(name, true); };
      const up = (e) => { e.preventDefault(); b.classList.remove('pressed'); this.touchHandlers.button(name, false); };
      b.addEventListener('touchstart', down, { passive: false });
      b.addEventListener('touchend', up, { passive: false });
      b.addEventListener('touchcancel', up, { passive: false });
    });
  }
}


// Helper minúsculo para no importar THREE aquí solo por un clamp.
function THREEMathClamp(v, a, b) {
  return Math.min(b, Math.max(a, v));
}
