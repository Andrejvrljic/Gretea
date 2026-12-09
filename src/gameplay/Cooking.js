import * as THREE from 'three';

/*
 * Cooking at home: ingredients are bought in the supermarket (Corner 24/7) and kept in the pantry (save game).
 * At the stove of one of your own houses press E: pick a recipe, the pot or the pan goes on the hob, it steams and
 * sizzles for a few seconds; then you eat it right there or pack it for the way (gameplay/Eating.js – cooked food
 * is the only thing that heals you). Some dishes give energy too.
 * Pot, pan, cutting board and the vegetables on it are Poly Haven models (CC0).
 */

const MAX_EACH = 20;

export const INGREDIENTS = {
  eggs: { name: 'Eier', unit: '6er-Pack', price: 4 },
  bread: { name: 'Brot', unit: 'Laib', price: 3 },
  tomatoes: { name: 'Tomaten', unit: '500 g', price: 3 },
  cheese: { name: 'Käse', unit: 'Stück', price: 5 },
  pasta: { name: 'Nudeln', unit: '500 g', price: 3 },
  rice: { name: 'Reis', unit: '500 g', price: 3 },
  veg: { name: 'Gemüse', unit: 'Paprika, Zwiebeln, Zucchini', price: 4 },
  fruit: { name: 'Obst', unit: 'Mango, Ananas, Limetten', price: 5 },
  chicken: { name: 'Hähnchen', unit: 'Brustfilet', price: 9 },
  fish: { name: 'Frischer Fisch', unit: 'Dorade vom Hafen', price: 11 },
};

/** tool: what goes on the hob. heal: health, energy: seconds of faster running (like the energy drink). */
export const RECIPES = [
  { id: 'eggs', name: 'Rührei mit Toast', needs: { eggs: 1, bread: 1 }, heal: 35, time: 4, tool: 'pan' },
  { id: 'toast', name: 'Überbackenes Käsebrot', needs: { bread: 1, cheese: 1 }, heal: 30, time: 3.5, tool: 'pan' },
  { id: 'omelette', name: 'Gemüse-Omelett', needs: { eggs: 1, veg: 1, cheese: 1 }, heal: 55, time: 5, tool: 'pan' },
  { id: 'pasta', name: 'Pasta Pomodoro', needs: { pasta: 1, tomatoes: 1, cheese: 1 }, heal: 60, time: 6, tool: 'pot' },
  { id: 'stirfry', name: 'Gemüsepfanne mit Reis', needs: { rice: 1, veg: 1 }, heal: 45, energy: 30, time: 5, tool: 'pan' },
  { id: 'curry', name: 'Hähnchen-Curry', needs: { chicken: 1, rice: 1, veg: 1 }, heal: 75, energy: 60, time: 7, tool: 'pot' },
  { id: 'fish', name: 'Dorade vom Herd mit Limette', needs: { fish: 1, veg: 1, fruit: 1 }, heal: 80, energy: 60, time: 6, tool: 'pan' },
  { id: 'fruit', name: 'Tropischer Obstsalat', needs: { fruit: 2 }, heal: 25, energy: 90, time: 2.5, tool: 'board' },
  { id: 'paella', name: 'Solana-Paella', needs: { rice: 1, fish: 1, chicken: 1, veg: 1, tomatoes: 1 }, heal: 100, energy: 180, time: 9, tool: 'pot', star: true },
];

const DOWN = new THREE.Vector3(0, -1, 0);

export class Cooking {
  constructor(game) {
    this.game = game;
    this.job = null; // { recipe, t, stove, I }
    this._rc = new THREE.Raycaster();
  }

  // ------------------------------------------------------------------ pantry (save game)
  get pantry() { const s = this.game.state; if (!s.pantry || typeof s.pantry !== 'object') s.pantry = {}; return s.pantry; }
  have(id) { return Math.max(0, Math.floor(this.pantry[id] || 0)); }
  canAdd(id, n = 1) { return this.have(id) + n <= MAX_EACH; }
  add(id, n = 1) { this.pantry[id] = Math.min(MAX_EACH, this.have(id) + n); }
  missing(r) { return Object.entries(r.needs).filter(([id, n]) => this.have(id) < n).map(([id]) => INGREDIENTS[id].name); }
  needsText(r) { return Object.entries(r.needs).map(([id, n]) => (n > 1 ? n + '× ' : '') + INGREDIENTS[id].name).join(', '); }
  effectText(r) { return `+${r.heal >= 100 ? 'volle' : r.heal} Gesundheit${r.energy ? ` · ${r.energy} s schneller` : ''}`; }
  pantryText() {
    const list = Object.keys(INGREDIENTS).filter((id) => this.have(id) > 0).map((id) => `${this.have(id)}× ${INGREDIENTS[id].name}`);
    return list.length ? list.join(' · ') : 'leer';
  }
  get maxEach() { return MAX_EACH; }

  // ------------------------------------------------------------------ stove panel
  open(stove) {
    const g = this.game;
    if (g.mode !== 'playing') return;
    g.mode = 'paused'; g.input.unlock(); g.touch?.show(false);
    this._esc = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); this.close(); } };
    addEventListener('keydown', this._esc, true);
    this._stove = stove;
    this._render();
    g.audio.play('ui');
  }
  close() {
    const g = this.game;
    if (this._esc) { removeEventListener('keydown', this._esc, true); this._esc = null; }
    g.menu.closePanel(); if (g.mode === 'paused') g.resume();
  }
  _render() {
    const g = this.game;
    const rows = RECIPES.map((r) => {
      const miss = this.missing(r);
      const E = this.game.eating, full = E.full;
      const btn = miss.length ? `<button class="btn ghost" disabled>Fehlt: ${miss.join(', ')}</button>`
        : `<span class="btn-pair"><button class="btn" data-cook="${r.id}" data-mode="eat">Essen</button><button class="btn ${full ? 'ghost' : ''}" data-cook="${r.id}" data-mode="pack" ${full ? 'disabled' : ''}>${full ? 'Rucksack voll' : 'Mitnehmen'}</button></span>`;
      return `<div class="row shop-row"><label><b>${r.star ? '★ ' : ''}${r.name}</b><br><small>${this.needsText(r)} · ${this.effectText(r)} · ${r.time} s</small></label>${btn}</div>`;
    }).join('');
    const E = g.eating;
    const p = g.shops._panel(`<h2>Küche</h2><p class="shop-sub">Vorrat: <b>${this.pantryText()}</b><br>Im Rucksack (${E.count} / ${E.maxMeals}): <b>${E.packedText()}</b></p><h3>Rezepte</h3>${rows}
      <p class="shop-note"><b>Nur selbst gekochtes Essen heilt dich.</b> <b>Essen</b> = gleich hier essen, <b>Mitnehmen</b> = in den Rucksack (max. ${E.maxMeals} Portionen), unterwegs mit <kbd>X</kbd> bzw. dem Knopf <b>ESSEN</b> essen. Zutaten gibt es im Supermarkt <b>Corner 24/7</b> in Midtown, Fisch und Obst auch in der Strandbar <b>Sunset Shack</b> (gelbe Quadrate auf der Karte).</p>`);
    p.querySelector('[data-close]')?.addEventListener('click', () => this.close());
    p.querySelectorAll('[data-cook]').forEach((b) => b.addEventListener('click', () => {
      const r = RECIPES.find((x) => x.id === b.dataset.cook); if (!r || this.missing(r).length) return;
      this.close(); this.start(r, this._stove, b.dataset.mode === 'pack' ? 'pack' : 'eat');
    }));
  }

  // ------------------------------------------------------------------ cooking
  start(r, stove, mode = 'eat') {
    const g = this.game, I = g.houses.inside; if (!I || this.job) return;
    if (mode === 'pack' && g.eating.full) return;
    for (const [id, n] of Object.entries(r.needs)) this.pantry[id] = this.have(id) - n;
    this.job = { r, t: 0, stove, I, sizzle: 0, steam: 0, mode };
    // face the stove
    const p = g.player, f = { x: Math.sin(stove.ry), z: Math.cos(stove.ry) };
    p.heading = Math.atan2(-f.x, -f.z);
    this._props(stove, I).catch(() => { /* models are decoration only */ });
    g.audio.play('pump', { vol: 0.25 }); // pot / pan put down
    g.save(false);
  }
  /** Gives the ingredients back (walked away, left the house). */
  cancel(msg) {
    const j = this.job; if (!j) return;
    this.job = null;
    for (const [id, n] of Object.entries(j.r.needs)) this.add(id, n);
    if (msg) this.game.hud.notify(msg);
  }
  get busy() { return !!this.job; }
  hint() { const j = this.job; return j ? `<b>${j.r.name}</b> · kocht … ${Math.min(99, Math.round(j.t / j.r.time * 100))} %` : null; }

  update(dt) {
    const j = this.job; if (!j) return;
    const g = this.game, p = g.player, s = j.stove;
    if (g.houses.inside !== j.I || p.dead) { this.cancel(); return; }
    const d = Math.hypot(p.position.x - s.x, p.position.z - s.z);
    if (d > 2.6 || p.seat) { this.cancel('Herd aus – du bist weggegangen. Die Zutaten sind wieder im Vorrat.'); return; }
    j.t += dt;
    // steam from the pot / pan, sizzling
    if (j.r.tool !== 'board' && (j.steam -= dt) <= 0 && s.hob) {
      j.steam = 0.16;
      const h = j.r.tool === 'pot' ? s.pot : s.pan;
      g.smoke.emit(h.x + (Math.random() - 0.5) * 0.1, h.y + (j.r.tool === 'pot' ? 0.19 : 0.05), h.z + (Math.random() - 0.5) * 0.1, (Math.random() - 0.5) * 0.05, 0.22 + Math.random() * 0.12, (Math.random() - 0.5) * 0.05, 1.1 + Math.random() * 0.5, 0.09, 1, 0.32);
    }
    if ((j.sizzle -= dt) <= 0) { j.sizzle = j.r.tool === 'pot' ? 1.1 : 0.55; g.audio.play(j.r.tool === 'board' ? 'chop' : j.r.tool === 'pot' ? 'simmer' : 'sizzle'); }
    if (j.t >= j.r.time) this._done(j);
  }
  _done(j) {
    const g = this.game, r = j.r, E = g.eating;
    this.job = null;
    const st = g.state.stats; st.cooked = (st.cooked || 0) + 1;
    g.audio.play('checkpoint');
    if (j.mode === 'pack' && E.pack(r.id)) {
      g.hud.big(r.name, 'passed', `In den Rucksack gepackt · ${E.count} / ${E.maxMeals} · unterwegs ${document.body.classList.contains('touch-on') ? 'ESSEN' : 'X'} zum Essen`, 2800);
    } else {
      g.hud.big(r.name, 'passed', `Fertig! Guten Appetit · ${this.effectText(r)}`, 2200);
      E.start(r.id);
    }
    g.save(false);
  }

  /** Pot or pan on the hob, cutting board with vegetables on the counter (loaded once, then cloned). */
  async _props(s, I) {
    const g = this.game, A = g.assets;
    if (!s.hob) {
      // height of the hob: first surface of the stove model from above, 0.9 m if the model is missing
      let top = 0.9;
      if (s.obj) {
        s.obj.updateMatrixWorld(true);
        this._rc.set(new THREE.Vector3(s.x, s.y + 1.6, s.z), DOWN); this._rc.far = 1.6;
        const hit = this._rc.intersectObject(s.obj, true).find((h) => h.point.y - s.y < 1.05 && h.point.y - s.y > 0.6);
        if (hit) top = hit.point.y - s.y;
      }
      const f = { x: Math.sin(s.ry), z: Math.cos(s.ry) }, rt = { x: Math.cos(s.ry), z: -Math.sin(s.ry) };
      const at = (a, b) => ({ x: s.x + f.x * a + rt.x * b, y: s.y + top, z: s.z + f.z * a + rt.z * b });
      s.hob = top; s.pot = at(-0.04, 0.13); s.pan = at(0.07, -0.13);
    }
    if (I.cookProps) return; // pot and pan stay on the hob after the first dish
    const [pot, pan, board, onion, lemon, avocado] = await Promise.all(['pot_enamel_01', 'brass_pan_01', 'wooden_cutting_board', 'yellow_onion', 'lemon', 'food_avocado_01']
      .map((n) => A.model(`props/${n}.glb`).then((m) => m.scene).catch(() => null)));
    if (g.houses.inside !== I || I.cookProps) return;
    const grp = new THREE.Group(); grp.name = 'cooking';
    const put = (src, x, y, z, ry, { shadow = true, k = 1 } = {}) => {
      if (!src) return null;
      const o = src.clone(true); o.position.set(x, y, z); o.rotation.y = ry; o.scale.setScalar(k);
      o.traverse((c) => { if (c.isMesh) { c.castShadow = shadow; c.receiveShadow = true; } });
      grp.add(o); return o;
    };
    const props = I.cookProps = {};
    props.pot = put(pot, s.pot.x, s.pot.y, s.pot.z, s.ry + 0.3, { k: 1.05 });
    props.pan = put(pan, s.pan.x, s.pan.y, s.pan.z, s.ry + Math.PI - 0.5, { k: 1.15 }); // handle towards the front
    if (s.board) {
      const [bx, bz] = s.board, by = s.y + 0.905, rt = { x: Math.cos(s.ry), z: -Math.sin(s.ry) }, f = { x: Math.sin(s.ry), z: Math.cos(s.ry) };
      put(board, bx, by, bz, s.ry + 0.08);
      const on = (src, a, b, y0, ry) => put(src, bx + rt.x * a + f.x * b, by + 0.022 + y0, bz + rt.z * a + f.z * b, ry, { shadow: false });
      on(onion, -0.12, 0.02, 0, 0.4); on(lemon, 0.0, -0.04, 0.05, 1.2); on(avocado, 0.12, 0.03, 0, 2.1);
    }
    I.group.add(grp);
  }
}
