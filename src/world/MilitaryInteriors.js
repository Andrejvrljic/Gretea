import * as THREE from 'three';
import { instanceModel } from './Vegetation.js';

/**
 * Walk-in interiors for Fort Solana: barracks (hall with rifle rack, two dormitories), the HQ (lobby with reception,
 * briefing room, radio room, commander's office), the guard house at the gate and the recruiting office.
 * Shells are real walls with door and window openings (sunlight falls through them, the camera and the player
 * collide with them); surfaces are Poly Haven photo-scanned PBR sets, furniture Poly Haven scans (all CC0).
 * The furniture is instanced and drawn only near the camera; interior surfaces get a soft fake "room light"
 * (emissive) at night so lit windows and the rooms behind them match.
 */

/** Opening in a wall: a = centre along the wall (world x for n/s walls, world z for e/w), w width, y0..y1 height. */
const op = (side, a, w, y0, y1, kind = 'window') => ({ side, a, w, y0, y1, kind });

export async function buildInteriors(K) {
  const { assets, engine, physics, add, collide, boxGeo, planeGeo, std, pbr, M, Y } = K;
  // interiors are seen from a few metres only: 1K sets everywhere (keeps GPU memory low), phones without the ARM maps
  const lite = !!assets.maxTexSize, T = (n) => assets.pbr(n, { dir: 'tex1k', arm: !lite });
  const [plaster, ceil, tiles, woodF, fabric, carpet, plate] = await Promise.all([
    T('plastered_wall_04'), T('ceiling_interior'), T('floor_tiles_06'), T('wood_floor'), T('fabric_pattern_05'), T('dirty_carpet'), T('metal_plate_02'),
  ]);

  // interior finishes (the warm emissive term is the "room light", driven by setNight)
  const room = [];
  // rgb: linear albedo multipliers (the photo scans are fairly dark; painted interiors need a brighter base colour)
  const warm = new THREE.Color(1, 0.93, 0.8);
  const inner = (set, rgb, extra = {}, boost = 1) => {
    const m = pbr(set, extra); m.color.setRGB(...rgb);
    m.emissive = m.color.clone().multiply(warm); m.emissiveMap = m.map; m.emissiveIntensity = 0; m.userData.boost = boost; room.push(m); return m;
  };
  const deck = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 };
  const I = {
    plaster: inner(plaster, [2.3, 2.25, 2.15]),
    beige: inner(plaster, [2.3, 2.1, 1.75]),
    ceiling: inner(ceil, [2.7, 3.1, 3.6], {}, 1.6),
    granite: inner(tiles, [1.7, 1.7, 1.7], deck),
    planks: inner(woodF, [1.15, 1.1, 1.05], deck),
    lino: inner(K.concreteSet, [2.6, 2.55, 2.4], { ...deck, roughness: 0.75 }),
    locker: inner(plate, [1.5, 1.9, 1.25], { metalness: 0.25, metalnessMap: null }),
    lockerDark: inner(plate, [0.7, 0.85, 0.6], { metalness: 0.25, metalnessMap: null }),
    mattress: inner(fabric, [1.9, 1.85, 1.75], { roughness: 0.95 }),
    blanket: inner(fabric, [0.75, 0.95, 0.5], { roughness: 1 }),
    wood: inner(woodF, [0.8, 0.75, 0.7]),
    carpet: inner(carpet, [8, 1.5, 1.5], { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    rug: inner(carpet, [4, 4.6, 3], { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  };
  const glassIn = std({ color: 0xa9bcc4, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.16, depthWrite: false });
  let roomK = 0; // current room light (setNight)
  /**
   * Furniture scans are loaded only when the player first comes near one of the buildings (saves loading time and
   * memory for everyone who never goes inside).
   */
  const NAMES = ['old_bed_frame', 'metal_office_desk', 'SchoolChair_01', 'drawer_cabinet', 'steel_frame_shelves_01', 'mounted_fluorescent_lights',
    'vintage_radio_transceiver', 'korean_fire_extinguisher_01', 'wall_clock', 'metal_stool_01', 'ArmChair_01', 'painted_wooden_cabinet',
    'standing_chalkboard_01', 'WoodenTable_01', 'old_military_crate', 'ammo_box', 'metal_jerrycan_green', 'rifle'];
  let models = null;
  const loadModels = () => models || (models = Promise.all(NAMES.map((n) => assets.model(`props/${n}.glb`))).then((arr) => {
    const G = Object.fromEntries(NAMES.map((n, i) => [n, arr[i]]));
    const furn = NAMES.slice(0, 14).filter((n) => n !== 'mounted_fluorescent_lights').map((n) => G[n]); // the crates, cans and rifles are shared with the yard
    // the furniture gets the same room light as the walls
    for (const g of furn) g.scene.traverse((o) => { if (o.isMesh && o.material.map && !room.includes(o.material)) { o.material.emissive = new THREE.Color(1, 0.93, 0.8); o.material.emissiveMap = o.material.map; o.material.emissiveIntensity = roomK; room.push(o.material); } });
    // phones: colour maps only (normal/roughness detail is invisible on a small screen, saves memory)
    if (lite) for (const g of [...furn, G.mounted_fluorescent_lights]) g.scene.traverse((o) => { if (o.isMesh) { const m = o.material; for (const k of ['normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']) m[k] = null; m.needsUpdate = true; } });
    G.mounted_fluorescent_lights.scene.traverse((o) => { if (o.isMesh && o.material.emissiveMap) { o.material.emissive = new THREE.Color(1, 0.97, 0.9); o.material.emissiveIntensity = 1.4; } });
    return G;
  }));

  // ------------------------------------------------------------------ walls
  /**
   * Straight wall from u0 to u1 along axis 'x' (at z = c) or 'z' (at x = c), thickness t centred on c, height h from y.
   * matP faces +normal, matN faces -normal. Openings cut doors/windows; windows get a frame and a glass pane,
   * colliders leave only the doors open.
   */
  const wallRun = (axis, c, u0, u1, y, h, t, matP, matN, ops = []) => {
    const sorted = ops.filter((o) => o.a + o.w / 2 > u0 && o.a - o.w / 2 < u1).sort((p, q) => p.a - q.a);
    const piece = (a0, a1, y0, y1) => {
      if (a1 - a0 < 0.02 || y1 - y0 < 0.02) return;
      const L = a1 - a0, um = (a0 + a1) / 2, hh = y1 - y0, cy = y + y0 + hh / 2;
      for (const [mat, s] of [[matP, 1], [matN, -1]]) {
        if (axis === 'x') add(boxGeo(L, hh, t / 2, 2), mat, um, cy, c + s * t / 4);
        else add(boxGeo(t / 2, hh, L, 2), mat, c + s * t / 4, cy, um);
      }
    };
    const col = (a0, a1, y0, y1) => {
      if (a1 - a0 < 0.02 || y1 - y0 < 0.02) return;
      const hl = (a1 - a0) / 2, um = (a0 + a1) / 2, hy = (y1 - y0) / 2;
      if (axis === 'x') collide(um, y + y0 + hy, c, hl, hy, t / 2); else collide(c, y + y0 + hy, um, t / 2, hy, hl);
    };
    let u = u0, cu = u0;
    for (const o of sorted) {
      const a0 = Math.max(u0, o.a - o.w / 2), a1 = Math.min(u1, o.a + o.w / 2);
      piece(u, a0, 0, h); piece(a0, a1, 0, o.y0); piece(a0, a1, o.y1, h);
      if (o.kind === 'door') { col(cu, a0, 0, h); col(a0, a1, o.y1, h); cu = a1; }
      else {
        // frame + glass
        const fw = 0.07, gy = y + (o.y0 + o.y1) / 2, gh = o.y1 - o.y0, gw = a1 - a0, gm = (a0 + a1) / 2;
        const pane = axis === 'x' ? new THREE.BoxGeometry(gw, gh, 0.02) : new THREE.BoxGeometry(0.02, gh, gw);
        add(pane, glassIn, axis === 'x' ? gm : c, gy, axis === 'x' ? c : gm, { cast: false });
        for (const [dw, dh, du, dy] of [[gw, fw, 0, gh / 2 - fw / 2], [gw, fw, 0, -gh / 2 + fw / 2], [fw, gh, gw / 2 - fw / 2, 0], [fw, gh, -gw / 2 + fw / 2, 0], [fw * 0.7, gh, 0, 0]]) {
          if (axis === 'x') add(new THREE.BoxGeometry(dw, dh, 0.1), M.frame, gm + du, gy + dy, c, { cast: false });
          else add(new THREE.BoxGeometry(0.1, dh, dw), M.frame, c, gy + dy, gm + du, { cast: false });
        }
        // inner sill
        if (axis === 'x') add(boxGeo(gw + 0.2, 0.04, t / 2 + 0.12, 1), I.wood, gm, y + o.y0, c, { cast: false });
        else add(boxGeo(t / 2 + 0.12, 0.04, gw + 0.2, 1), I.wood, c, y + o.y0, gm, { cast: false });
      }
      u = a1;
    }
    piece(u, u1, 0, h); col(cu, u1, 0, h);
  };
  /** Open door leaf (swung inwards against the wall). hinge = position along the wall, dir = +1/-1 to the side it opens to. */
  const leaf = (axis, c, hinge, w, h, inward, y = Y) => {
    if (axis === 'x') { add(new THREE.BoxGeometry(0.05, h, w), M.door, hinge, y + h / 2, c + inward * (w / 2 + 0.2)); collide(hinge, y + h / 2, c + inward * (w / 2 + 0.2), 0.03, h / 2, w / 2); }
    else { add(new THREE.BoxGeometry(w, h, 0.05), M.door, c + inward * (w / 2 + 0.2), y + h / 2, hinge); collide(c + inward * (w / 2 + 0.2), y + h / 2, hinge, w / 2, h / 2, 0.03); }
  };
  /**
   * Hollow storey: four outer walls (exterior material outside, finish inside), floor, ceiling.
   * open: openings per side (n = +z face, s = -z, e = +x, w = -x). roofCol: add a ceiling collider.
   */
  const hollow = ({ x0, x1, z0, z1, y = Y, h, t = 0.3, ext, int, floor, floorTile = 2, open = [], roofCol = false }) => {
    const sd = (k) => open.filter((o) => o.side === k);
    wallRun('x', z1 - t / 2, x0, x1, y, h, t, ext, int, sd('n'));
    wallRun('x', z0 + t / 2, x0, x1, y, h, t, int, ext, sd('s'));
    wallRun('z', x1 - t / 2, z0 + t, z1 - t, y, h, t, ext, int, sd('e'));
    wallRun('z', x0 + t / 2, z0 + t, z1 - t, y, h, t, int, ext, sd('w'));
    add(planeGeo(x1 - x0 - 2 * t, z1 - z0 - 2 * t, floorTile), floor, (x0 + x1) / 2, y + 0.04, (z0 + z1) / 2, { cast: false });
    const cg = planeGeo(x1 - x0 - 2 * t, z1 - z0 - 2 * t, 2.4); cg.rotateX(Math.PI);
    add(cg, I.ceiling, (x0 + x1) / 2, y + h - 0.01, (z0 + z1) / 2, { cast: false });
    if (roofCol) collide((x0 + x1) / 2, y + h + 0.1, (z0 + z1) / 2, (x1 - x0) / 2, 0.1, (z1 - z0) / 2);
    // skirting board
    const sk = 0.1;
    for (const [w, d, x, z] of [[x1 - x0 - 2 * t, 0.02, (x0 + x1) / 2, z1 - t - 0.01], [x1 - x0 - 2 * t, 0.02, (x0 + x1) / 2, z0 + t + 0.01], [0.02, z1 - z0 - 2 * t, x1 - t - 0.01, (z0 + z1) / 2], [0.02, z1 - z0 - 2 * t, x0 + t + 0.01, (z0 + z1) / 2]])
      add(new THREE.BoxGeometry(w, sk, d), M.frame, x, y + sk / 2 + 0.04, z, { cast: false, recv: false });
  };
  const ceilingLight = (x, y, z, ry = 0) => lamps.push({ x, y, z, rot: ry });
  const box = (w, h, d, mat, x, y, z, { cast = false, col = true } = {}) => { const m = add(boxGeo(w, h, d, 1), mat, x, y + h / 2, z, { cast }); if (col) collide(x, y + h / 2, z, w / 2, h / 2, d / 2); return m; };

  // furniture placements (instanced per model)
  const beds = [], desks = [], chairs = [], cabs = [], shelves = [], lamps = [], radios = [], exts = [], clocks = [], stools = [], arms = [], woodCabs = [], boards = [], tables = [], crates = [], ammo = [], cans = [], rifles = [];
  const R90 = Math.PI / 2;

  // ------------------------------------------------------------------ instanced furniture, one group per building
  const rooms = [], opt = { cast: false, maxDist: 90 };
  const fit = (gltf, want) => { // scale models to their real size (some scans come in odd units)
    if (!want) return 1;
    const s = new THREE.Box3().setFromObject(gltf.scene).getSize(new THREE.Vector3());
    return want / Math.max(s.x, s.y, s.z);
  };
  let rifleModel = null;
  const rifleHolder = (rifleG) => { // the rifle scan lies along its length axis: stand it upright, 1 m long
    if (rifleModel) return rifleModel;
    const rs = rifleG.scene.clone(true), sz = new THREE.Box3().setFromObject(rs).getSize(new THREE.Vector3());
    const holder = new THREE.Group(); holder.add(rs);
    if (sz.x >= sz.z) rs.rotation.z = Math.PI / 2; else rs.rotation.x = -Math.PI / 2;
    holder.updateMatrixWorld(true); const b2 = new THREE.Box3().setFromObject(holder);
    rs.position.y -= b2.min.y; rs.position.x -= (b2.min.x + b2.max.x) / 2; rs.position.z -= (b2.min.z + b2.max.z) / 2;
    return (rifleModel = { gltf: { scene: holder }, k: 1 / Math.max(sz.x, sz.y, sz.z) });
  };
  const LISTS = { beds, desks, chairs, cabs, shelves, lamps, radios, exts, clocks, stools, arms, woodCabs, boards, tables, crates, ammo, cans, rifles };
  /** Stores everything collected for the building in x0..x1 / z0..z1 (instanced when the player comes near) and empties the lists. */
  const flush = (x0, x1, z0, z1) => {
    const data = {}; for (const [k, l] of Object.entries(LISTS)) { data[k] = l.slice(); l.length = 0; }
    rooms.push({ x0, x1, z0, z1, data, group: null, loading: false });
  };
  const furnish = (r, G) => {
    const group = new THREE.Group(); group.name = 'interior-furniture'; const d = r.data;
    const place = (gltf, list, want, k0 = 1) => {
      if (!list.length) return;
      const k = fit(gltf, want) * k0;
      group.add(instanceModel(gltf, list.map((p) => ({ ...p, scale: (p.s ?? 1) * k })), engine, opt));
    };
    place(G.old_bed_frame, d.beds); place(G.metal_office_desk, d.desks); place(G.SchoolChair_01, d.chairs); place(G.drawer_cabinet, d.cabs);
    place(G.steel_frame_shelves_01, d.shelves, 2.14); place(G.mounted_fluorescent_lights, d.lamps); place(G.vintage_radio_transceiver, d.radios);
    place(G.korean_fire_extinguisher_01, d.exts); place(G.wall_clock, d.clocks); place(G.metal_stool_01, d.stools, 0, 0.75); place(G.ArmChair_01, d.arms);
    place(G.painted_wooden_cabinet, d.woodCabs); place(G.standing_chalkboard_01, d.boards); place(G.WoodenTable_01, d.tables);
    place(G.old_military_crate, d.crates, 0.9); place(G.ammo_box, d.ammo, 0.45); place(G.metal_jerrycan_green, d.cans, 0.45);
    if (d.rifles.length) { const rm = rifleHolder(G.rifle); place(rm.gltf, d.rifles, 0, rm.k); }
    r.data = null;
    // compile the new materials off the frame before the group appears (no hitch when walking up to the door)
    const done = () => { K.group.add(group); r.group = group; };
    const rr = engine.renderer;
    if (rr.compileAsync) rr.compileAsync(group, engine.camera, engine.scene).then(done, done); else done();
  };

  // ------------------------------------------------------------------ barracks: hall + two dormitories
  for (const b of K.BARRACKS) {
    const w = b.x1 - b.x0, cx = (b.x0 + b.x1) / 2, zN = b.z + b.d / 2, zS = b.z - b.d / 2, H1 = 3.6, t = 0.3;
    const wins = []; for (let x = b.x0 + 3; x < b.x1 - 2; x += 4) if (Math.abs(x - cx) >= 3) wins.push(x);
    const open = [];
    for (const s of ['n', 's']) { for (const x of wins) open.push(op(s, x, 1.6, 1.25, 2.55)); open.push(op(s, cx, 2.2, 0, 2.6, 'door')); }
    hollow({ x0: b.x0, x1: b.x1, z0: zS, z1: zN, h: H1, ext: M.block, int: I.beige, floor: I.lino, floorTile: 2, open });
    // upper storey stays a closed block
    add(boxGeo(w, b.h - H1, b.d, 2), M.block, cx, Y + H1 + (b.h - H1) / 2, b.z); collide(cx, Y + H1 + (b.h - H1) / 2, b.z, w / 2, (b.h - H1) / 2, b.d / 2);
    // double doors swung inwards
    for (const [s, zc] of [[1, zN - t], [-1, zS + t]]) { leaf('x', zc, cx - 1.08, 1.05, 2.55, -s); leaf('x', zc, cx + 1.08, 1.05, 2.55, -s); }
    // hall partitions with doorways into the dorms
    const zi0 = zS + t, zi1 = zN - t;
    for (const px of [cx - 3, cx + 3]) wallRun('z', px, zi0, zi1, Y, H1, 0.2, I.beige, I.beige, [op('', b.z, 1.6, 0, 2.4, 'door')]);
    // hall: rifle rack, notice board, extinguishers, clock, bench of ammo crates
    box(0.08, 1.5, 2.6, I.wood, cx - 2.84, Y + 0.04, b.z - 3.2);                    // back board
    box(0.34, 0.14, 2.6, I.wood, cx - 2.66, Y + 0.04, b.z - 3.2, { col: false });  // butt rest
    box(0.3, 0.05, 2.6, I.wood, cx - 2.68, Y + 1.05, b.z - 3.2, { col: false });   // barrel rail
    collide(cx - 2.66, Y + 0.75, b.z - 3.2, 0.2, 0.75, 1.3);
    for (let i = 0; i < 6; i++) rifles.push({ x: cx - 2.62, y: Y + 0.18, z: b.z - 4.25 + i * 0.42, rot: R90 });
    boards.push({ x: cx + 2.4, y: Y, z: b.z - 3.4, rot: -R90 });
    exts.push({ x: cx + 2.75, y: Y, z: zN - 1.4, rot: -R90 }, { x: cx - 2.75, y: Y, z: zS + 1.4, rot: R90 });
    clocks.push({ x: cx - 2.88, y: Y + 2.85, z: b.z, rot: R90 }, { x: cx + 2.88, y: Y + 2.85, z: b.z, rot: -R90 });
    crates.push({ x: cx + 2.3, y: Y, z: b.z + 3.6, rot: R90 });
    ceilingLight(cx, Y + H1, b.z - 2.5, R90); ceilingLight(cx, Y + H1, b.z + 2.5, R90);
    // dormitories: beds under the windows (head to the wall), lockers between, tables down the middle
    for (const x of wins) for (const s of [1, -1]) {
      const zw = s > 0 ? zi1 : zi0;
      beds.push({ x, y: Y + 0.04, z: zw - s * 1.08, rot: s > 0 ? Math.PI : 0 });
      box(0.86, 0.16, 1.9, I.mattress, x, Y + 0.42, zw - s * 1.1, { col: false });
      box(0.88, 0.05, 1.3, I.blanket, x, Y + 0.58, zw - s * 1.38, { col: false });
      collide(x, Y + 0.35, zw - s * 1.08, 0.46, 0.35, 1.02);
      crates.push({ x, y: Y + 0.04, z: zw - s * 2.45, rot: 0, s: 0.75 });
      // lockers (two side by side) between this window and the next
      if (wins.includes(x + 4)) for (const dx of [1.68, 2.32]) {
        box(0.62, 1.95, 0.52, I.locker, x + dx, Y + 0.04, zw - s * 0.27);
        add(new THREE.BoxGeometry(0.02, 1.7, 0.01), I.lockerDark, x + dx, Y + 1.05, zw - s * 0.535, { cast: false });
        for (const vy of [1.65, 1.72, 1.79]) add(new THREE.BoxGeometry(0.32, 0.02, 0.01), I.lockerDark, x + dx, Y + vy, zw - s * 0.535, { cast: false });
      }
    }
    for (const side of [-1, 1]) {
      const dx0 = side < 0 ? b.x0 + t : cx + 3.1, dx1 = side < 0 ? cx - 3.1 : b.x1 - t, mid = (dx0 + dx1) / 2;
      for (const tx of [mid - 6, mid, mid + 6]) {
        tables.push({ x: tx, y: Y + 0.04, z: b.z, rot: 0, s: 1.35 }); collide(tx, Y + 0.4, b.z, 1.22, 0.4, 0.45);
        for (const sx of [-0.7, 0.7]) for (const sz of [-1, 1]) chairs.push({ x: tx + sx, y: Y + 0.04, z: b.z + sz * 0.95, rot: sz > 0 ? Math.PI : 0 });
      }
      for (let lx = dx0 + 2.5; lx < dx1 - 1; lx += 4.2) ceilingLight(lx, Y + H1, b.z, R90);
      shelves.push({ x: side < 0 ? dx0 + 0.3 : dx1 - 0.3, y: Y + 0.04, z: b.z, rot: R90 });
      ammo.push({ x: side < 0 ? dx0 + 0.3 : dx1 - 0.3, y: Y + 1.0, z: b.z - 0.2, rot: R90 }, { x: side < 0 ? dx0 + 0.3 : dx1 - 0.3, y: Y + 0.15, z: b.z + 0.25, rot: R90 });
      cans.push({ x: side < 0 ? dx0 + 0.32 : dx1 - 0.32, y: Y + 1.73, z: b.z + 0.2, rot: R90 });
      collide(side < 0 ? dx0 + 0.3 : dx1 - 0.3, Y + 1.07, b.z, 0.27, 1.07, 0.56);
    }
    flush(b.x0, b.x1, zS, zN);
  }

  // ------------------------------------------------------------------ HQ: lobby, briefing room, radio room, office
  {
    const Q = K.HQ, cx = (Q.x0 + Q.x1) / 2, cz = (Q.z0 + Q.z1) / 2, d = Q.z1 - Q.z0, w = Q.x1 - Q.x0, H1 = 4.4, t = 0.3;
    const open = [];
    for (let x = Q.x0 + 3; x < Q.x1 - 2; x += 3.5) { if (Math.abs(x - cx) < 4) continue; for (const s of ['n', 's']) open.push(op(s, x, 2, 1.3, 3.1)); }
    open.push(op('n', cx, 3.2, 0, 2.8, 'door'));
    hollow({ x0: Q.x0, x1: Q.x1, z0: Q.z0, z1: Q.z1, h: H1, ext: M.block, int: I.plaster, floor: I.granite, floorTile: 2.4, open });
    add(boxGeo(w, Q.h - H1, d, 2), M.block, cx, Y + H1 + (Q.h - H1) / 2, cz); collide(cx, Y + H1 + (Q.h - H1) / 2, cz, w / 2, (Q.h - H1) / 2, d / 2);
    leaf('x', Q.z1 - t, cx - 1.6, 1.55, 2.75, -1); leaf('x', Q.z1 - t, cx + 1.6, 1.55, 2.75, -1);
    const zi0 = Q.z0 + t, zi1 = Q.z1 - t, xL = cx - 7, xR = cx + 7;
    // partitions: lobby | briefing (west) and lobby | radio room + office (east)
    wallRun('z', xL, zi0, zi1, Y, H1, 0.2, I.plaster, I.plaster, [op('', zi1 - 4, 1.5, 0, 2.4, 'door')]);
    wallRun('z', xR, zi0, zi1, Y, H1, 0.2, I.plaster, I.plaster, [op('', zi1 - 4, 1.5, 0, 2.4, 'door')]);
    wallRun('x', cz, xR + 0.1, Q.x1 - t, Y, H1, 0.2, I.plaster, I.plaster, [op('', xR + 4, 1.5, 0, 2.4, 'door')]);
    // wooden floor in the commander's office
    add(planeGeo(Q.x1 - t - xR - 0.1, cz - zi0 - 0.1, 2), I.planks, (xR + Q.x1 - t) / 2, Y + 0.05, (zi0 + cz) / 2, { cast: false });
    // lobby: reception counter, waiting chairs, flag stand, clock, extinguisher
    desks.push({ x: cx, y: Y + 0.04, z: cz - 1, rot: Math.PI }); collide(cx, Y + 0.4, cz - 1, 1.0, 0.4, 0.48);
    chairs.push({ x: cx, y: Y + 0.04, z: cz - 2.2, rot: 0 });
    radios.push({ x: cx + 0.6, y: Y + 0.83, z: cz - 1.1, rot: Math.PI });
    // waiting chairs along the side walls, clear of the doorways into the wings (zi1 - 4)
    for (const sx of [-1, 1]) for (let i = 0; i < 3; i++) arms.push({ x: cx + sx * 5.9, y: Y + 0.04, z: zi1 - 6.6 - i * 1.1, rot: -sx * R90 });
    for (const sx of [-1, 1]) collide(cx + sx * 5.9, Y + 0.5, zi1 - 7.7, 0.45, 0.5, 1.7);
    clocks.push({ x: cx - 4.5, y: Y + 2.9, z: zi0 + 0.02, rot: 0 });
    // regimental flag on the wall behind the reception and a red runner from the door
    add(new THREE.PlaneGeometry(3.6, 2.25), std({ map: K.flagTex, roughness: 0.9 }), cx, Y + 2.65, zi0 + 0.03, { cast: false });
    add(planeGeo(2.4, 9, 2), I.carpet, cx, Y + 0.06, zi1 - 4.6, { cast: false });
    exts.push({ x: cx - 6.6, y: Y, z: zi1 - 0.6, rot: R90 }, { x: cx + 6.6, y: Y, z: zi0 + 0.6, rot: -R90 });
    woodCabs.push({ x: cx - 3, y: Y + 0.04, z: zi0 + 0.35, rot: 0 }, { x: cx + 3, y: Y + 0.04, z: zi0 + 0.35, rot: 0 });
    for (const sx of [-3, 3]) collide(cx + sx, Y + 0.6, zi0 + 0.35, 0.6, 0.6, 0.32);
    for (const lz of [cz - 5, cz, cz + 5]) ceilingLight(cx, Y + H1, lz, 0);
    // briefing room (west): two chalkboards at the west wall, rows of chairs facing them, a big map table
    const bx0 = Q.x0 + t, bx1 = xL - 0.1;
    boards.push({ x: bx0 + 0.6, y: Y + 0.04, z: cz - 2, rot: R90 }, { x: bx0 + 0.6, y: Y + 0.04, z: cz + 2, rot: R90 });
    for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) chairs.push({ x: bx0 + 4.5 + r * 1.6, y: Y + 0.04, z: cz - 4.5 + c * 1.8, rot: -R90 });
    tables.push({ x: bx0 + 2.6, y: Y + 0.04, z: cz, rot: R90, s: 1.35 }); collide(bx0 + 2.6, Y + 0.4, cz, 0.45, 0.4, 1.22);
    radios.push({ x: bx0 + 2.6, y: Y + 0.78, z: cz + 0.6, rot: -R90 });
    for (let lx = bx0 + 2.5; lx < bx1; lx += 4.5) for (const lz of [cz - 4, cz + 4]) ceilingLight(lx, Y + H1, lz, 0);
    // radio room (east, front): desks along the outer wall with radios and stools, shelves
    const rx0 = xR + 0.1, rx1 = Q.x1 - t;
    for (let i = 0; i < 4; i++) {
      const x = rx0 + 2.4 + i * 4.2;
      desks.push({ x, y: Y + 0.04, z: zi1 - 0.6, rot: Math.PI }); collide(x, Y + 0.4, zi1 - 0.6, 1.0, 0.4, 0.48);
      radios.push({ x: x - 0.4, y: Y + 0.83, z: zi1 - 0.5, rot: Math.PI });
      stools.push({ x: x - 0.3, y: Y + 0.04, z: zi1 - 1.55, rot: 0 });
    }
    const mtx = (rx0 + rx1) / 2, mtz = (cz + zi1) / 2 - 0.8;
    tables.push({ x: mtx, y: Y + 0.04, z: mtz, rot: 0, s: 1.6 }); collide(mtx, Y + 0.45, mtz, 1.45, 0.45, 0.53);
    for (const sx of [-0.8, 0.8]) for (const sz of [-1, 1]) chairs.push({ x: mtx + sx, y: Y + 0.04, z: mtz + sz * 1.05, rot: sz > 0 ? Math.PI : 0 });
    radios.push({ x: mtx - 0.5, y: Y + 0.92, z: mtz, rot: 0 });
    boards.push({ x: rx0 + 0.8, y: Y + 0.04, z: (cz + zi1) / 2 - 2.5, rot: R90 });
    shelves.push({ x: rx1 - 0.35, y: Y + 0.04, z: cz + 2.5, rot: -R90 }); collide(rx1 - 0.35, Y + 1.07, cz + 2.5, 0.27, 1.07, 0.56);
    ammo.push({ x: rx1 - 0.35, y: Y + 1.0, z: cz + 2.3, rot: -R90 });
    for (let lx = rx0 + 2.5; lx < rx1; lx += 4.5) ceilingLight(lx, Y + H1, (cz + zi1) / 2, 0);
    // commander's office (east, back): desk with armchair, visitor chairs, cabinets, clock
    const ox = (rx0 + rx1) / 2 + 2, oz = (zi0 + cz) / 2;
    add(planeGeo(5, 4, 2), I.rug, ox, Y + 0.07, oz, { cast: false });
    desks.push({ x: ox, y: Y + 0.05, z: oz, rot: 0 }); collide(ox, Y + 0.4, oz, 1.0, 0.4, 0.48);
    arms.push({ x: ox, y: Y + 0.05, z: oz - 1.25, rot: 0 });
    chairs.push({ x: ox - 0.6, y: Y + 0.05, z: oz + 1.3, rot: Math.PI }, { x: ox + 0.6, y: Y + 0.05, z: oz + 1.3, rot: Math.PI });
    radios.push({ x: ox + 0.55, y: Y + 0.84, z: oz + 0.05, rot: 0 });
    for (let i = 0; i < 3; i++) { cabs.push({ x: rx1 - 0.3, y: Y + 0.05, z: zi0 + 1.2 + i * 1.2, rot: -R90 }); }
    collide(rx1 - 0.3, Y + 0.94, zi0 + 2.4, 0.26, 0.94, 1.8);
    woodCabs.push({ x: rx0 + 1.5, y: Y + 0.05, z: zi0 + 0.35, rot: 0 }); collide(rx0 + 1.5, Y + 0.6, zi0 + 0.35, 0.6, 0.6, 0.32);
    clocks.push({ x: ox, y: Y + 3, z: cz - 0.12, rot: Math.PI });
    // flag behind the desk, a lounge corner (armchairs + low table on a rug), shelf with files and crates
    add(new THREE.PlaneGeometry(2.9, 1.8), std({ map: K.flagTex, roughness: 0.9 }), ox, Y + 2.5, zi0 + 0.03, { cast: false });
    const lx = rx0 + 3.4;
    add(planeGeo(4.4, 3, 2), I.rug, lx, Y + 0.07, oz, { cast: false });
    tables.push({ x: lx, y: Y + 0.05, z: oz, rot: R90 }); collide(lx, Y + 0.3, oz, 0.35, 0.3, 0.9);
    arms.push({ x: lx - 1.35, y: Y + 0.05, z: oz, rot: R90 }, { x: lx + 1.35, y: Y + 0.05, z: oz, rot: -R90 });
    for (const sx of [-1.35, 1.35]) collide(lx + sx, Y + 0.5, oz, 0.42, 0.5, 0.42);
    shelves.push({ x: rx0 + 0.4, y: Y + 0.05, z: cz - 2.2, rot: R90 }); collide(rx0 + 0.4, Y + 1.07, cz - 2.2, 0.27, 1.07, 0.56);
    crates.push({ x: rx0 + 0.45, y: Y + 0.05, z: zi0 + 1.4, rot: 0, s: 0.8 });
    boards.push({ x: ox + 3.2, y: Y + 0.05, z: zi0 + 0.7, rot: 0 });
    exts.push({ x: rx0 + 0.5, y: Y, z: cz - 0.7, rot: R90 });
    for (let lx = rx0 + 2.5; lx < rx1; lx += 4.5) ceilingLight(lx, Y + H1, oz, 0);
    flush(Q.x0, Q.x1, Q.z0, Q.z1);
  }

  // ------------------------------------------------------------------ guard house at the gate
  {
    const g = K.GATEHOUSE, x0 = g.x - 4.5, x1 = g.x + 4.5, z0 = g.z - 3.5, z1 = g.z + 3.5;
    hollow({ x0, x1, z0, z1, h: 3.4, ext: M.block, int: I.plaster, floor: I.lino, open: [
      op('n', g.x, 7.6, 1.35, 2.65), op('s', g.x, 7.6, 1.35, 2.65), op('e', g.z, 5.4, 1.35, 2.65), op('w', g.z + 1.2, 1.0, 0, 2.2, 'door'),
    ], roofCol: true });
    leaf('z', x0 + 0.3, g.z + 1.2 + 0.5, 0.95, 2.15, 1);
    desks.push({ x: x1 - 0.8, y: Y + 0.04, z: g.z, rot: -R90 }); collide(x1 - 0.8, Y + 0.4, g.z, 0.48, 0.4, 1.0);
    radios.push({ x: x1 - 0.75, y: Y + 0.83, z: g.z - 0.5, rot: -R90 });
    chairs.push({ x: x1 - 1.9, y: Y + 0.04, z: g.z + 0.2, rot: R90 });
    stools.push({ x: g.x - 1, y: Y + 0.04, z: z1 - 1.2, rot: 0 });
    cabs.push({ x: x0 + 0.6, y: Y + 0.04, z: z0 + 0.6, rot: R90 }); collide(x0 + 0.6, Y + 0.94, z0 + 0.6, 0.26, 0.94, 0.58);
    exts.push({ x: x0 + 0.5, y: Y, z: g.z - 0.5, rot: R90 });
    clocks.push({ x: g.x, y: Y + 2.95, z: z0 + 0.32, rot: 0 });
    shelves.push({ x: g.x - 2.6, y: Y + 0.04, z: z0 + 0.6, rot: 0 }); collide(g.x - 2.6, Y + 1.07, z0 + 0.6, 0.56, 1.07, 0.27);
    ammo.push({ x: g.x - 2.6, y: Y + 1.0, z: z0 + 0.6, rot: 0 });
    ceilingLight(g.x, Y + 3.4, g.z, 0);
    flush(x0, x1, z0, z1);
  }

  // ------------------------------------------------------------------ recruiting office (container)
  {
    const r = K.RECRUIT, y = Y * 0.4, x0 = r.x - 6, x1 = r.x + 6, z0 = r.z - 2.3, z1 = r.z + 2.3;
    hollow({ x0, x1, z0, z1, y, h: 3, t: 0.2, ext: M.containers[0], int: I.plaster, floor: I.planks, open: [
      op('n', r.x - 2.5, 3, 1.2, 2.4), op('n', r.door.x, 1.1, 0, 2.2, 'door'),
    ], roofCol: true });
    leaf('x', z1 - 0.2, r.door.x + 0.55, 1.0, 2.15, -1, y);
    // counter with recruiter's desk, radio, applicants' chairs, cabinets, notice boards
    desks.push({ x: r.x - 1.5, y: y + 0.04, z: r.z - 0.6, rot: 0 }); collide(r.x - 1.5, y + 0.4, r.z - 0.6, 1.0, 0.4, 0.48);
    chairs.push({ x: r.x - 1.5, y: y + 0.04, z: r.z - 1.65, rot: 0 }, { x: r.x - 2.1, y: y + 0.04, z: r.z + 0.6, rot: Math.PI }, { x: r.x - 0.9, y: y + 0.04, z: r.z + 0.6, rot: Math.PI });
    radios.push({ x: r.x - 0.9, y: y + 0.83, z: r.z - 0.7, rot: 0 });
    cabs.push({ x: x0 + 0.5, y: y + 0.04, z: r.z - 1, rot: R90 }, { x: x0 + 0.5, y: y + 0.04, z: r.z + 0.4, rot: R90 });
    collide(x0 + 0.5, y + 0.94, r.z - 0.3, 0.26, 0.94, 1.3);
    boards.push({ x: r.x + 3.6, y: y + 0.04, z: z0 + 0.7, rot: 0 });
    exts.push({ x: r.door.x - 0.9, y, z: z1 - 0.45, rot: Math.PI });
    clocks.push({ x: r.x - 1.5, y: y + 2.4, z: z0 + 0.22, rot: 0 });
    for (const lx of [r.x - 3, r.x + 1.5]) ceilingLight(lx, y + 3, r.z, 0);
    // recruiting poster on the back wall
    const tex = K.canvasSign(['DEIN WEG ZUM MILITÄR', 'Wache · Mechaniker · Pilot', '3 Schichten = Militärpass'], { w: 1024, h: 512, bg: '#2f3d2a', fg: '#e8e2cf', border: '#c9a54a', font: ['bold 84px Arial', 'bold 58px Arial', 'bold 50px Arial'] });
    add(new THREE.PlaneGeometry(2.4, 1.2), std({ map: tex, roughness: 0.8 }), r.x + 1.2, y + 1.7, z0 + 0.21, { cast: false });
    flush(x0, x1, z0, z1);
  }

  void physics;
  return {
    /** Shows the furniture of a building only while the camera is close (it is invisible from further away). */
    update(cam) {
      for (const r of rooms) {
        const dx = Math.max(r.x0 - cam.x, 0, cam.x - r.x1), dz = Math.max(r.z0 - cam.z, 0, cam.z - r.z1), d2 = dx * dx + dz * dz;
        if (!r.group) { if (!r.loading && d2 < 70 * 70 && cam.y < 60) { r.loading = true; loadModels().then((G) => furnish(r, G)).catch((e) => { console.warn('interior', e); r.loading = false; }); } continue; }
        r.group.visible = d2 < 28 * 28 && cam.y < 40;
      }
    },
    /** Fake room light: interiors glow softly at night, very slightly by day (no bounce light otherwise). */
    setNight(n) { const k = 0.08 + Math.max(0, n - 0.25) * 0.45; roomK = k; for (const m of room) m.emissiveIntensity = k * (m.userData.boost ?? 1); },
  };
}
