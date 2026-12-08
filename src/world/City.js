import { AIRPORT_AREA } from './Airport.js';
import * as THREE from 'three';
import { CityLayout, DISTRICT, SIDEWALK, CURB_H, CITY_MAX, CITY_EDGE, BEACH, BAY, ROAD_HALF, BEACH_BAR, PIER } from './CityLayout.js';
import { createMaterials } from './Materials.js';
import { createBuildingMaterial, generateBuildings } from './Buildings.js';
import { buildGround } from './Ground.js';
import { createOcean } from './Ocean.js';
import { Seabed } from './Seabed.js';
import { createPalms, instanceModel } from './Vegetation.js';
import { createStreetLights, TrafficLights, streetFurniturePlacements } from './Props.js';
import { rng } from '../core/utils.js';
import { culling, updateCulledSets } from './Culling.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export class City {
  constructor(engine, assets, physics, settings) {
    this.engine = engine; this.assets = assets; this.physics = physics; this.settings = settings;
    this.layout = new CityLayout(1337);
    this.group = new THREE.Group(); this.group.name = 'city';
  }

  async build(onStep = () => {}) {
    const { engine, assets, layout, physics } = this;
    physics?.beginBatch();
    onStep('Materialien');
    this.mats = await createMaterials(assets, engine);
    onStep('Straßen & Strand');
    const ground = buildGround(layout, this.mats, engine);
    this.groundGroup = ground.group; // grenades read the surface type of these meshes
    this.group.add(ground.group);
    for (const c of ground.colliders) {
      if (c.type === 'trimesh') physics?.addStaticTrimesh(c.vertices, c.indices, { terrain: c.tag === 'sand' });
      else physics?.addStaticBox(c.x, c.y, c.z, c.hx, c.hy, c.hz);
    }

    onStep('Gebäude');
    const bmat = createBuildingMaterial(engine, this.mats.textures);
    const b = generateBuildings(layout, 99);
    this.buildingData = b;
    for (const g of b.geometries) {
      const m = new THREE.Mesh(g, bmat); m.castShadow = true; m.receiveShadow = true; m.matrixAutoUpdate = false;
      this.group.add(m);
    }
    for (const c of b.colliders) c.h = physics?.addStaticBox(c.x, c.y, c.z, c.hx, c.hy, c.hz); // handle: switched off while you are inside
    if (b.neon) {
      this.neonMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: 0xffffff });
      const neon = new THREE.Mesh(b.neon, this.neonMat); neon.matrixAutoUpdate = false; this.group.add(neon);
    }
    // shop awnings
    const aw = new THREE.Group();
    const awMat = engine.prepMaterial(new THREE.MeshStandardMaterial({ roughness: 0.8, vertexColors: true, side: THREE.DoubleSide }));
    const awGeo = [];
    for (const a of b.awnings) {
      // awning on the longer street-facing side (choose the side closest to a road)
      const g = new THREE.BoxGeometry(a.x1 - a.x0, 0.08, 1.8); g.rotateX(0.32);
      const col = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < col.length; i += 3) { col[i] = a.color[0]; col[i + 1] = a.color[1] * 0.85; col[i + 2] = a.color[2] * 0.8; }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const bl = layout.blockAt((a.x0 + a.x1) / 2, (a.z0 + a.z1) / 2);
      const front = bl && Math.abs(a.z0 - (bl.z0 + SIDEWALK)) < Math.abs(a.z1 - (bl.z1 - SIDEWALK)) ? -1 : 1;
      g.translate((a.x0 + a.x1) / 2, a.y, front < 0 ? a.z0 - 0.85 : a.z1 + 0.85);
      if (front > 0) { /* mirrored slope */ }
      awGeo.push(g);
    }
    if (awGeo.length) {
      const m = new THREE.Mesh(mergeGeometries(awGeo), awMat); m.castShadow = true; m.receiveShadow = true; aw.add(m);
    }
    this.group.add(aw);

    onStep('Ozean');
    this.ocean = await createOcean(assets, engine);
    this.group.add(this.ocean);
    this.seabed = new Seabed(engine, assets);
    this.group.add(this.seabed.group);

    onStep('Vegetation');
    this.footprints = b.footprints;
    this.lots = b.lots; // every building that can be bought and entered (gameplay/Houses.js)
    const palms = this._palmPlacements(b.footprints);
    this.palmCount = palms.length;
    const pv = createPalms(palms, engine, { foliage: this.settings.get('foliage') });
    this.group.add(pv.group);
    // destructible objects (grenades): visual instance + its static collider, switched off while destroyed
    this.destructibles = [];
    const reg = (items, colliders) => {
      const refs = colliders.map((c) => physics?.addStaticCylinder(c.x, c.y, c.z, c.r, c.h));
      for (const it of items) { it.collider = refs[it.colliderIdx] || null; this.destructibles.push(it); }
    };
    reg(pv.items, pv.colliders);

    onStep('Straßenbeleuchtung');
    this.streetLights = createStreetLights(layout, engine);
    this.group.add(this.streetLights.group);
    reg(this.streetLights.items, this.streetLights.colliders);
    this.trafficLights = new TrafficLights(layout, engine);
    this.group.add(this.trafficLights.group);
    reg(this.trafficLights.items, this.trafficLights.colliders);

    onStep('Stadtmobiliar');
    const fp = streetFurniturePlacements(layout, 11);
    // keep the bridge approach (x = 0, north of the city) free
    for (const k in fp) if (Array.isArray(fp[k])) fp[k] = fp[k].filter((p) => !(Math.abs(p.x) < 13 && p.z < -556));
    // beach promenade lamps
    for (let z = BAY.wallZ + 20; z < 1200; z += 26) fp.parkLamp.push({ x: BEACH.promenadeEnd - 4, z, y: CURB_H, rot: 0 });
    for (let x = -540; x < 580; x += 24) if (Math.abs(x) > 13) fp.parkLamp.push({ x, z: BAY.wallZ + 4, y: CURB_H, rot: 0 });
    const models = await Promise.all([
      assets.model('props/fire_hydrant.glb'), assets.model('props/metal_trash_can.glb'), assets.model('props/painted_wooden_bench.glb'),
      assets.model('props/modular_street_seating.glb'), assets.model('props/planter_box_01.glb'), assets.model('props/concrete_road_barrier.glb'),
      assets.model('props/wooden_crate_01.glb'), assets.model('props/Barrel_01.glb'), assets.model('props/CoffeeCart_01.glb'),
      assets.model('props/street_lamp_01.glb'), assets.model('props/shrub_02.glb'),
    ]);
    const [hyd, trash, bench, seat, planter, barrier, crate, barrel, cart, lamp, shrub] = models;
    const props = new THREE.Group();
    props.add(instanceModel(hyd, fp.hydrant, engine));
    props.add(instanceModel(trash, fp.trash, engine));
    props.add(instanceModel(bench, fp.bench, engine));
    props.add(instanceModel(seat, fp.seating, engine, { cast: true }));
    props.add(instanceModel(planter, fp.planter, engine));
    props.add(instanceModel(barrier, fp.barrier, engine));
    props.add(instanceModel(crate, fp.crate, engine));
    props.add(instanceModel(barrel, fp.barrel, engine));
    props.add(instanceModel(cart, fp.cart, engine, { cast: true }));
    props.add(instanceModel(lamp, fp.parkLamp, engine, { cast: true, maxDist: 400 }));
    props.add(instanceModel(shrub, fp.shrub, engine, { alphaFix: true, cast: true, maxDist: 300 }));
    this.group.add(props);
    for (const p of [...fp.hydrant, ...fp.trash]) physics?.addStaticCylinder(p.x, p.y, p.z, 0.3, 0.9);
    for (const p of fp.parkLamp) physics?.addStaticCylinder(p.x, p.y, p.z, 0.15, 3.8);
    this.parkLamps = fp.parkLamp;
    // lamp glow for park lamps (lantern at ~3.4m)
    this._lampGlow(fp.parkLamp);

    this.group.traverse((o) => { if (o.isMesh && !o.isInstancedMesh) { o.updateMatrix(); } });
    this.engine.scene.add(this.group);
    if (physics) { const r = physics.flushStatic(); console.log('static physics batched:', r.shapes, 'shapes ->', r.colliders, 'colliders'); }
    // world boundary walls
    if (physics) {
      // west and south: at the far end of the suburbs, so the outer towns can be driven into
      physics.addStaticBox(-1760, 20, -170, 2, 160, 1980); // west: tall enough for the hills west of the bay
      physics.addStaticBox(100, 20, 1760, 1900, 70, 2);
      // east: far out at sea (room for the submarines above the deep sea floor); north: behind the North Hills
      physics.addStaticBox(2000, 20, -200, 2, 70, 1960); // the detailed (wavy) ocean grid reaches x = 2020
      physics.addStaticBox(100, 20, -2140, 1900, 70, 2);
    }
    return this;
  }

  _lampGlow(list) {
    const geo = new THREE.SphereGeometry(0.16, 10, 8);
    this.lampGlowMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 0.8, 0.55) });
    const im = new THREE.InstancedMesh(geo, this.lampGlowMat, list.length);
    const m = new THREE.Matrix4();
    list.forEach((p, i) => { m.makeTranslation(p.x, p.y + 3.42, p.z); im.setMatrixAt(i, m); });
    im.computeBoundingSphere(); this.group.add(im);
  }

  _palmPlacements(footprints) {
    const r = rng(2024);
    const out = [];
    const L = this.layout;
    const inFootprint = (x, z, pad = 2.5) => footprints.some((f) => x > f.x0 - pad && x < f.x1 + pad && z > f.z0 - pad && z < f.z1 + pad);
    // beach promenade: double row
    for (let z = BAY.wallZ + 8; z < 1500; z += 9 + r() * 4) {
      out.push({ x: CITY_EDGE + 5 + r() * 3, z, scale: 0.9 + r() * 0.35, rot: r() * 6.28, y: CURB_H });
      if (r() < 0.8) out.push({ x: BEACH.promenadeEnd - 11 + r() * 4, z: z + 4, scale: 0.85 + r() * 0.4, rot: r() * 6.28, y: CURB_H });
    }
    // sand palms (clusters near the promenade)
    for (let i = 0; i < 60; i++) out.push({ x: BEACH.promenadeEnd + 4 + r() * 30, z: -500 + r() * 1700, scale: 0.8 + r() * 0.5, rot: r() * 6.28, y: 0.05 });
    // bay promenade
    for (let x = -540; x < 560; x += 18 + r() * 6) { const z = BAY.wallZ + 6 + r(); if (Math.abs(x) > 14) out.push({ x, z, scale: 0.9 + r() * 0.3, rot: r() * 6.28, y: CURB_H }); }
    for (const b of L.blocks) {
      const lx0 = b.x0 + SIDEWALK, lx1 = b.x1 - SIDEWALK, lz0 = b.z0 + SIDEWALK, lz1 = b.z1 - SIDEWALK;
      // sidewalk rows on avenues (east-west avenues every other road + all beachfront blocks)
      const sidewalkPalms = b.district === DISTRICT.BEACH || b.district === DISTRICT.RESIDENTIAL || b.district === DISTRICT.PARK || (b.bj % 2 === 0) || (b.district === DISTRICT.DOWNTOWN);
      if (sidewalkPalms) {
        const inset = 3.1;
        for (let x = b.x0 + 18; x < b.x1 - 16; x += 16 + r() * 4) {
          out.push({ x, z: b.z0 + inset, scale: 0.9 + r() * 0.3, rot: r() * 6.28, y: CURB_H });
          out.push({ x: x + 6, z: b.z1 - inset, scale: 0.9 + r() * 0.3, rot: r() * 6.28, y: CURB_H });
        }
        if (b.district !== DISTRICT.DOWNTOWN) for (let z = b.z0 + 18; z < b.z1 - 16; z += 18 + r() * 4) {
          out.push({ x: b.x0 + inset, z, scale: 0.9 + r() * 0.3, rot: r() * 6.28, y: CURB_H });
          out.push({ x: b.x1 - inset, z: z + 5, scale: 0.9 + r() * 0.3, rot: r() * 6.28, y: CURB_H });
        }
      }
      const n = b.district === DISTRICT.PARK ? 34 : b.district === DISTRICT.RESIDENTIAL ? 14 : b.district === DISTRICT.MIDTOWN ? 2 : b.district === DISTRICT.PARKING ? 4 : 0;
      for (let k = 0, tries = 0; k < n && tries < 200; tries++) {
        const x = lx0 + 3 + r() * (lx1 - lx0 - 6), z = lz0 + 3 + r() * (lz1 - lz0 - 6);
        if (inFootprint(x, z)) continue;
        if (b.district === DISTRICT.PARKING && Math.abs(z - (lz0 + lz1) / 2) < 30) continue;
        out.push({ x, z, scale: 0.8 + r() * 0.45, rot: r() * 6.28, y: CURB_H }); k++;
      }
    }
    // outskirts (west & south) sparse palms
    for (let i = 0; i < 120; i++) {
      const side = r() < 0.5;
      const x = side ? -650 - r() * 900 : -600 + r() * 1150, z = side ? -560 + r() * 1700 : 600 + r() * 900;
      if (x > AIRPORT_AREA.x0 - 40 && x < AIRPORT_AREA.x1 + 40 && z > AIRPORT_AREA.z0 - 300 && z < AIRPORT_AREA.z1) continue; // keep the airport and its approach clear
      out.push({ x, z, scale: 0.8 + r() * 0.5, rot: r() * 6.28, y: 0 });
    }
    // remove any palm standing on a road
    const BB = BEACH_BAR; // the beach bar deck stays free
    return out.filter((p) => !L.isOnRoad(p.x, p.z) && !(p.x > BB.x0 - 3 && p.x < BB.x1 + 3 && p.z > BB.z0 - 3 && p.z < BB.z1 + 3)
      && !(p.x > PIER.x0 - 6 && Math.abs(p.z - PIER.z) < PIER.w / 2 + 4)); // the jetty stays free too
  }

  update(dt, sky, camera) {
    if (camera) { culling.update(camera); updateCulledSets(camera); this.seabed?.update(camera); }
    this.trafficLights.update(dt);
    const night = sky.nightFactor;
    this.streetLights.setNight(night);
    if (this.lampGlowMat) this.lampGlowMat.color.setRGB(1, 0.8, 0.55).multiplyScalar(0.5 + night * 5);
    if (this.neonMat) this.neonMat.color.setScalar(0.22 + night * 0.75);
  }
}
