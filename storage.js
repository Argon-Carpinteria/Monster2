// ============================================================================
// Caza del Éter: Umbral de Ceniza — storage.js
// Capa de datos: catálogo de materiales, niveles de forja y persistencia
// del perfil del jugador en localStorage. Sin dependencias de THREE.
// ============================================================================

export const ITEMS = {
  escamaIgnia:    { name: 'Escama Ígnea',      rarity: 1, desc: 'Placa mineral que cubre el lomo del Ignisaurio. Base de toda forja.' },
  garraCeniza:    { name: 'Garra de Ceniza',   rarity: 2, desc: 'Garra desprendida al romper sus patas. Ligera y afilada.' },
  membranaCeniza: { name: 'Membrana de Ceniza',rarity: 2, desc: 'Piel alada, flexible y resistente al calor.' },
  cuernoUmbral:   { name: 'Cuerno de Umbral',  rarity: 3, desc: 'Cuerno curvado arrancado de su cabeza. Duro como el acero de faro.' },
  nucleoBrasa:    { name: 'Núcleo de Brasa',   rarity: 4, desc: 'Corazón térmico del coloso. Late con luz de éter.' },
  ojoEter:        { name: 'Ojo de Éter',       rarity: 5, desc: 'Aún observa. Los maestros forjadores pagan fortunas por él.' },
};

// Niveles de arma (Gran Espada): multiplicador de daño y coste de mejora.
export const WEAPON_TIERS = [
  { name: 'Gran Espada de Ceniza I',   mult: 1.00, tint: 0xb9c2cc, glow: 0x3a4a55, cost: null },
  { name: 'Gran Espada de Ceniza II',  mult: 1.22, tint: 0xc9a06a, glow: 0xff7a3c, cost: { escamaIgnia: 8, garraCeniza: 2 } },
  { name: 'Gran Espada Umbral III',    mult: 1.50, tint: 0x8a6f9e, glow: 0xff4d6d, cost: { escamaIgnia: 12, cuernoUmbral: 2, nucleoBrasa: 1 } },
];

// Niveles de armadura: reducción de daño y coste de mejora.
export const ARMOR_TIERS = [
  { name: 'Armadura del Rastreador I',  def: 0.00, tint: 0x8a8f96, cost: null },
  { name: 'Armadura del Rastreador II', def: 0.12, tint: 0xb0793f, cost: { escamaIgnia: 7, membranaCeniza: 2 } },
  { name: 'Armadura Umbral III',        def: 0.24, tint: 0x4a3d5e, cost: { escamaIgnia: 10, nucleoBrasa: 2, ojoEter: 1 } },
];

const SAVE_KEY = 'cazaDelEter.save.v1';

function createDefaultProfile() {
  return {
    v: 1,
    materials: {},
    weaponLevel: 1,
    armorLevel: 1,
    records: [],            // { result: 'abatido' | 'capturado' | 'fallido', timeSec, date }
    settings: {
      quality: 'high',      // 'low' | 'medium' | 'high'
      sensitivity: 1.0,     // multiplicador de cámara
      shake: true,           // sacudida de cámara
      sfx: true,             // sonido sintetizado
    },
  };
}

export const Storage = {
  profile: null,

  load() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (raw) {
        const data = JSON.parse(raw);
        // Fusión tolerante con el perfil por defecto (versiones futuras).
        this.profile = Object.assign(createDefaultProfile(), data);
        this.profile.settings = Object.assign(createDefaultProfile().settings, data.settings || {});
      }
    } catch (e) {
      console.warn('[storage] Guardado corrupto, se crea uno nuevo.', e);
    }
    if (!this.profile) this.profile = createDefaultProfile();
    return this.profile;
  },

  save() {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(this.profile));
    } catch (e) {
      console.warn('[storage] No se pudo guardar el perfil.', e);
    }
  },

  // --- materiales -----------------------------------------------------------
  countMaterial(id) {
    return this.profile.materials[id] || 0;
  },

  addMaterial(id, qty) {
    this.profile.materials[id] = (this.profile.materials[id] || 0) + (qty || 0);
    this.save();
  },

  addMaterials(list) {
    for (const it of list) this.addMaterial(it.id, it.qty);
  },

  canAfford(cost) {
    if (!cost) return true;
    for (const id in cost) {
      if (this.countMaterial(id) < cost[id]) return false;
    }
    return true;
  },

  spend(cost) {
    if (!this.canAfford(cost)) return false;
    for (const id in cost) {
      this.profile.materials[id] -= cost[id];
      if (this.profile.materials[id] <= 0) delete this.profile.materials[id];
    }
    this.save();
    return true;
  },

  // --- forja ----------------------------------------------------------------
  craftWeapon(nextLevel) {
    const tier = WEAPON_TIERS[nextLevel - 1];
    if (!tier || !tier.cost || !this.spend(tier.cost)) return false;
    this.profile.weaponLevel = nextLevel;
    this.save();
    return true;
  },

  craftArmor(nextLevel) {
    const tier = ARMOR_TIERS[nextLevel - 1];
    if (!tier || !tier.cost || !this.spend(tier.cost)) return false;
    this.profile.armorLevel = nextLevel;
    this.save();
    return true;
  },

  // --- registros de caza ----------------------------------------------------
  addRecord(result, timeSec) {
    this.profile.records.push({ result, timeSec, date: new Date().toISOString() });
    if (this.profile.records.length > 30) this.profile.records.shift();
    this.save();
  },

  stats() {
    const r = this.profile.records || [];
    const done = r.filter(x => x.result !== 'fallido');
    const best = done.length ? Math.min(...done.map(x => x.timeSec)) : null;
    const captured = r.filter(x => x.result === 'capturado' || x.result === 'captured').length;
    return { total: done.length, captured, best };
  },

  resetAll() {
    this.profile = createDefaultProfile();
    this.save();
  },
};
