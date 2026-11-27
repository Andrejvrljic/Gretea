import * as THREE from 'three';
import { CharacterLibrary, AnimState } from '../entities/Characters.js';

/** Visual test scenes used during development (?test=chars). */
export async function charTest(engine, assets, q) {
  const lib = new CharacterLibrary(assets, engine);
  await lib.load(q.get('only') ? [q.get('only')] : undefined);
  const armDir = (rest) => { const a = rest.p.get('LeftArm'), b = rest.p.get('LeftForeArm'); return b.clone().sub(a).normalize().toArray().map((v) => v.toFixed(2)).join(','); };
  console.log('src armDir', armDir(lib.src.rest), 'src upleg', lib.src.rest.p.get('LeftLeg').clone().sub(lib.src.rest.p.get('LeftUpLeg')).normalize().toArray().map((v)=>v.toFixed(2)).join(','));
  for (const [k, m] of Object.entries(lib.models)) console.log('armDir', k, armDir(m.rest), 'upleg', m.rest.p.get('LeftLeg').clone().sub(m.rest.p.get('LeftUpLeg')).normalize().toArray().map((v)=>v.toFixed(2)).join(','), 'hipsY', m.rest.p.get('Hips').y.toFixed(3), 'head', (m.rest.p.get('HeadTop_End')||m.rest.p.get('Head')).y.toFixed(3));
  Object.values(lib.models)[0].scene.traverse((o) => { if (o.isMesh) console.log('mat', o.material.name, o.material.type, 'map', !!o.material.map, 'em', o.material.emissive?.getHexString(), !!o.material.emissiveMap, 'spec', !!o.material.specularColorMap, !!o.material.specularIntensityMap, o.material.specularIntensity, 'rough', o.material.roughness, !!o.material.roughnessMap, 'metal', o.material.metalness, !!o.material.metalnessMap); });
  for (const [k, m] of Object.entries(lib.models)) console.log('model', k, 'h', m.height.toFixed(3), 'minY', m.minY.toFixed(3), 'bones', m.bones.size, 'clips', Object.keys(m.clips).join(','));
  const keys = q.get('only') ? [q.get('only')] : Object.keys(lib.models);
  const anim = q.get('anim') || 'walk';
  const chars = [];
  keys.forEach((k, i) => {
    for (let v = 0; v < 2; v++) {
      const c = lib.create(k, { seed: i * 10 + v + 1, variation: v === 1 });
      c.root.position.set(570 + i * 1.6, 0.15, 40 + v * 2.5);
      engine.scene.add(c.root);
      const st = new AnimState(c); st.play(anim, 0);
      c.mixer.update(+(q.get('t') || 0.3));
      chars.push(c);
    }
  });
  if (q.get('close')) { engine.camera.position.set(570, 1.55, 41.2); engine.camera.lookAt(570, 1.5, 40); } else if (q.get('only')) { engine.camera.position.set(570.8, 1.3, 45.5); engine.camera.lookAt(570.8, 0.95, 41); } else { engine.camera.position.set(573.5, 1.6, 47.5); engine.camera.lookAt(573.5, 1.0, 40); }
  return { update(dt) { /* static pose for screenshots */ }, chars, lib };
}

export async function carTest(engine, assets, physics, q) {
  const { VehicleFactory } = await import('../entities/Vehicle.js');
  const f = new VehicleFactory(engine, assets, physics);
  await f.load();
  const types = ['sports', 'concept', 'sedan', 'taxi', 'police', 'suv', 'pickup', 'van'];
  const cars = types.map((t, i) => f.create(t, { x: 553.5, y: 1.2, z: -30 + i * 7.5 }, Math.PI * (q.get('flip') ? 0 : 1), { seed: i + 3 }));
  for (let k = 0; k < 90; k++) { for (const c of cars) c.phys.step(1 / 60); physics.world.step(); }
  for (const c of cars) { c.sync(); c.update(0, 0); }
  const cam = (q.get('cam') || '540,3.2,-36').split(',').map(Number);
  engine.camera.position.set(...cam); const lk = (q.get('look') || '553.5,0.8,-6').split(',').map(Number); engine.camera.lookAt(...lk);
  return { cars, update() {} };
}
