import * as THREE from 'three';
import { makeCanvas, canvasTexture } from '../core/utils.js';

/**
 * Port Solana International – runway (2 km, along Z) in the western suburbs with apron, terminal,
 * control tower and hangar. The suburb generator keeps this area free (AIRPORT_AREA).
 */
export const RUNWAY = { x: -1300, z0: -330, z1: 1650, w: 60 };
export const AIRPORT_AREA = { x0: -1460, x1: -1100, z0: -420, z1: 1720 };
export const GEAR_HEIGHT = 4.6; // fuselage centre above the ground on the landing gear

export function onRunway(x, z, pad = 0) {
  return Math.abs(x - RUNWAY.x) < RUNWAY.w / 2 + pad && z > RUNWAY.z0 - pad && z < RUNWAY.z1 + pad;
}

function runwayTexture() {
  const W = 256, H = 4096, c = makeCanvas(W, H), g = c.getContext('2d');
  g.fillStyle = '#2f3236'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 9000; i++) { const v = 35 + Math.random() * 30; g.fillStyle = `rgba(${v},${v + 2},${v + 5},0.5)`; g.fillRect(Math.random() * W, Math.random() * H, 2, 2); }
  // tyre marks near both touchdown zones
  g.fillStyle = 'rgba(15,15,15,0.35)';
  for (const z0 of [0.08, 0.78]) for (let i = 0; i < 60; i++) g.fillRect(W * (0.35 + Math.random() * 0.3), H * (z0 + Math.random() * 0.14), 3 + Math.random() * 4, 30 + Math.random() * 80);
  g.fillStyle = '#e8e8e8';
  for (let z = 0.06; z < 0.94; z += 0.02) g.fillRect(W / 2 - 3, H * z, 6, H * 0.011);                 // centre line
  g.fillRect(6, 0, 5, H); g.fillRect(W - 11, 0, 5, H);                                               // edge lines
  for (const z of [0.012, 0.963]) for (let i = 0; i < 12; i++) { if (i === 5 || i === 6) continue; g.fillRect(16 + i * 19.5, H * z, 12, H * 0.025); } // threshold piano keys
  for (const z of [0.07, 0.11, 0.84, 0.88]) { g.fillRect(W * 0.22, H * z, 18, H * 0.018); g.fillRect(W * 0.78 - 18, H * z, 18, H * 0.018); } // touchdown marks
  g.font = 'bold 60px Arial'; g.textAlign = 'center';
  g.save(); g.translate(W / 2, H * 0.055); g.fillText('36', 0, 0); g.restore();
  g.save(); g.translate(W / 2, H * 0.945); g.rotate(Math.PI); g.fillText('18', 0, 0); g.restore();
  return canvasTexture(c, { aniso: 16 });
}

function facadeTexture() {
  const c = makeCanvas(512, 256), g = c.getContext('2d');
  g.fillStyle = '#cfd5da'; g.fillRect(0, 0, 512, 256);
  for (let x = 0; x < 512; x += 32) { g.fillStyle = '#2b4356'; g.fillRect(x + 3, 40, 26, 150); g.fillStyle = 'rgba(170,210,240,0.35)'; g.fillRect(x + 3, 40, 26, 40); }
  g.fillStyle = '#1b2fa8'; g.fillRect(0, 210, 512, 14);
  return canvasTexture(c, { repeat: true });
}

export function buildAirport(engine, physics) {
  const group = new THREE.Group(); group.name = 'airport';
  const std = (o) => engine.prepMaterial(new THREE.MeshStandardMaterial(o));
  const R = RUNWAY, L = R.z1 - R.z0, cz = (R.z0 + R.z1) / 2;
  const add = (geo, mat, x, y, z, collide) => {
    const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.receiveShadow = true; m.castShadow = y > 0.5; group.add(m);
    if (collide && physics) { geo.computeBoundingBox(); const b = geo.boundingBox; physics.addStaticBox(x, y + (b.max.y + b.min.y) / 2, z, (b.max.x - b.min.x) / 2, (b.max.y - b.min.y) / 2, (b.max.z - b.min.z) / 2); }
    return m;
  };
  // runway, taxiway, apron (flat, drawn slightly above the grass/streets)
  const rwy = new THREE.PlaneGeometry(R.w, L).rotateX(-Math.PI / 2);
  const rtex = runwayTexture();
  add(rwy, std({ map: rtex, roughness: 0.92 }), R.x, 0.06, cz);
  const tarmac = std({ color: 0x4a4e53, roughness: 0.95 });
  add(new THREE.PlaneGeometry(26, L - 200).rotateX(-Math.PI / 2), tarmac, R.x + 95, 0.05, cz);       // parallel taxiway
  for (const z of [R.z0 + 120, cz, R.z1 - 120]) add(new THREE.PlaneGeometry(70, 22).rotateX(-Math.PI / 2), tarmac, R.x + 60, 0.055, z); // connectors
  add(new THREE.PlaneGeometry(120, 520).rotateX(-Math.PI / 2), std({ color: 0x8c9096, roughness: 0.9 }), R.x + 170, 0.05, cz);  // apron
  // runway edge lights (white) and threshold lights (green / red)
  const lightGeo = new THREE.BoxGeometry(0.5, 0.35, 0.5);
  const edge = new THREE.InstancedMesh(lightGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 3, 2.6) }), Math.ceil(L / 60) * 2 + 40);
  const m4 = new THREE.Matrix4(); let n = 0;
  for (let z = R.z0; z <= R.z1; z += 60) for (const s of [-1, 1]) edge.setMatrixAt(n++, m4.makeTranslation(R.x + s * (R.w / 2 + 1), 0.2, z));
  edge.count = n; group.add(edge);
  for (const [z, col] of [[R.z0 - 2, 0x00ff66], [R.z1 + 2, 0xff2020]]) {
    const th = new THREE.InstancedMesh(lightGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(3) }), 16);
    for (let i = 0; i < 16; i++) th.setMatrixAt(i, m4.makeTranslation(R.x - R.w / 2 + 2 + i * (R.w - 4) / 15, 0.2, z));
    group.add(th);
  }
  // terminal with glass facade, control tower, hangar
  const fac = facadeTexture(); fac.repeat.set(6, 1);
  const term = std({ map: fac, roughness: 0.4, metalness: 0.3 });
  add(new THREE.BoxGeometry(40, 18, 300).translate(0, 9, 0), term, R.x + 255, 0, cz, true);
  add(new THREE.CylinderGeometry(22, 22, 3, 6, 1).translate(0, 19.5, 0), std({ color: 0xe8ecef, roughness: 0.5 }), R.x + 255, 0, cz, false); // roof canopy
  const tx = R.x + 240, tz = cz - 260;
  add(new THREE.CylinderGeometry(3.2, 4.5, 48, 20).translate(0, 24, 0), std({ color: 0xdfe3e6, roughness: 0.6 }), tx, 0, tz, true);
  add(new THREE.CylinderGeometry(8, 6, 7, 12).translate(0, 51.5, 0), std({ color: 0x1d3346, roughness: 0.05, metalness: 0.8 }), tx, 0, tz, false);
  add(new THREE.CylinderGeometry(8.6, 8.6, 1, 12).translate(0, 55.5, 0), std({ color: 0xffffff }), tx, 0, tz, false);
  const hang = new THREE.CylinderGeometry(30, 30, 90, 24, 1, false, -Math.PI / 2, Math.PI); hang.rotateX(Math.PI / 2); hang.scale(1, 0.55, 1);
  add(hang, std({ color: 0xaab2b9, roughness: 0.55, metalness: 0.6, side: THREE.DoubleSide }), R.x + 200, 0, cz + 360, true);
  // big sign
  const sc = makeCanvas(1024, 128), sg = sc.getContext('2d');
  sg.fillStyle = '#1b2fa8'; sg.fillRect(0, 0, 1024, 128); sg.fillStyle = '#fff'; sg.font = 'bold 64px Arial'; sg.textAlign = 'center'; sg.textBaseline = 'middle';
  sg.fillText('PORT SOLANA INTERNATIONAL', 512, 66);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(60, 7.5), new THREE.MeshBasicMaterial({ map: canvasTexture(sc, { mipmaps: false }) }));
  sign.position.set(R.x + 234.8, 14, cz); sign.rotation.y = -Math.PI / 2; group.add(sign);
  engine.scene.add(group);
  return group;
}
