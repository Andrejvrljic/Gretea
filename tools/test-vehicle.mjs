// Headless vehicle dynamics test: node tools/test-vehicle.mjs [type]
import { Physics } from '../src/physics/Physics.js';
import { VehiclePhysics, VEHICLE_SPECS } from '../src/entities/VehiclePhysics.js';
await Physics.init();
const types = process.argv[2] ? [process.argv[2]] : Object.keys(VEHICLE_SPECS);
for (const t of types) {
  const ph = new Physics();
  ph.addStaticBox(0, -1, 0, 5000, 1, 5000);
  const v = new VehiclePhysics(ph, VEHICLE_SPECS[t], { x: 0, y: 1.0, z: 0 }, 0);
  const dt = 1 / 60; let time = 0; const res = {};
  // settle
  for (let i = 0; i < 120; i++) { v.step(dt); ph.world.step(); }
  res.rideY = v.body.translation().y.toFixed(3);
  v.input.throttle = 1; let t100 = null, top = 0;
  for (let i = 0; i < 60 * 40; i++) { v.step(dt); ph.world.step(); time += dt; const kmh = v.forwardSpeed * 3.6; if (!t100 && kmh >= 100) t100 = time; top = Math.max(top, kmh); if (i === 60 * 40 - 1) res.gear = v.gear; }
  res.t100 = t100?.toFixed(2); res.top = top.toFixed(0);
  // brake from current speed to 0 (measure from 100 km/h)
  v.reset(0, 1, 0, 0); for (let i = 0; i < 60; i++) { v.step(dt); ph.world.step(); }
  v.input.throttle = 1; let z0 = 0; for (let i = 0; i < 60 * 30; i++) { v.step(dt); ph.world.step(); if (v.forwardSpeed * 3.6 >= 100) break; }
  v.input.throttle = 0; v.input.brake = 1; z0 = v.body.translation().z; let bt = 0;
  for (let i = 0; i < 60 * 15 && v.forwardSpeed > 0.3; i++) { v.step(dt); ph.world.step(); bt += dt; }
  res.brake100 = (v.body.translation().z - z0).toFixed(1) + 'm/' + bt.toFixed(1) + 's';
  // steady turn at ~60 km/h
  v.input.brake = 0; v.reset(0, 1, 0, 0); for (let i = 0; i < 60; i++) { v.step(dt); ph.world.step(); }
  for (let i = 0; i < 60 * 30; i++) { v.input.throttle = v.forwardSpeed * 3.6 < 60 ? 0.7 : 0; v.step(dt); ph.world.step(); }
  v.input.steer = 1; let maxRoll = 0, lat = 0;
  for (let i = 0; i < 60 * 6; i++) { v.input.throttle = v.forwardSpeed * 3.6 < 60 ? 0.6 : 0; v.step(dt); ph.world.step(); const r = v.body.rotation(); const uy = 1 - 2 * (r.x * r.x + r.z * r.z); maxRoll = Math.max(maxRoll, Math.acos(Math.min(1, uy)) * 57.3); const av = v.body.angvel().y; lat = Math.abs(av * v.speed) / 9.81; }
  res.turnSpeed = (v.speed * 3.6).toFixed(0); res.latG = lat.toFixed(2); res.maxRollDeg = maxRoll.toFixed(1); res.flipped = v.isUpsideDown();
  // curb test: drive into 15cm step at 30 km/h
  ph.addStaticBox(0, 0.075, 300, 20, 0.075, 5);
  v.reset(0, 1, 250, 0); v.input.steer = 0; for (let i = 0; i < 30; i++) { v.step(dt); ph.world.step(); }
  for (let i = 0; i < 60 * 8; i++) { v.input.throttle = v.forwardSpeed * 3.6 < 30 ? 0.6 : 0; v.step(dt); ph.world.step(); }
  res.curbZ = v.body.translation().z.toFixed(1);
  console.log(t.padEnd(8), JSON.stringify(res));
}
