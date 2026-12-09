/** Keyboard / mouse (pointer lock) / gamepad / touch input with action mapping. */
export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set(); this.pressed = new Set();
    this.mouse = { dx: 0, dy: 0, wheel: 0, left: false, right: false };
    this.locked = false; this.enabled = true;
    this.gamepad = null;
    this.touch = { move: { x: 0, y: 0 }, look: { x: 0, y: 0 }, buttons: new Set() };
    addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    addEventListener('mousemove', (e) => { if (this.locked) { this.mouse.dx += e.movementX; this.mouse.dy += e.movementY; } });
    addEventListener('mousedown', (e) => { if (!this.enabled) return; if (e.button === 0) { this.mouse.left = true; this.pressed.add('Mouse0'); } if (e.button === 2) this.mouse.right = true; });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.mouse.left = false; if (e.button === 2) this.mouse.right = false; });
    addEventListener('wheel', (e) => { this.mouse.wheel += Math.sign(e.deltaY); }, { passive: true });
    addEventListener('contextmenu', (e) => { if (this.locked) e.preventDefault(); });
    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === this.canvas; this.onLockChange?.(this.locked); });
    addEventListener('gamepadconnected', (e) => { this.gamepad = e.gamepad.index; });
  }

  lock() { if (!this.locked && this.canvas.requestPointerLock) { try { const p = this.canvas.requestPointerLock({ unadjustedMovement: true }); p?.catch?.(() => this.canvas.requestPointerLock()); } catch { this.canvas.requestPointerLock(); } } }
  unlock() { if (document.pointerLockElement) document.exitPointerLock(); }

  down(code) { return this.keys.has(code); }
  hit(code) { return this.pressed.has(code); }

  _pad() {
    if (this.gamepad === null) return null;
    const p = navigator.getGamepads?.()[this.gamepad];
    return p && p.connected ? p : null;
  }

  /** Movement axes (-1..1): x = right, y = forward. */
  moveAxis() {
    let x = (this.down('KeyD') || this.down('ArrowRight') ? 1 : 0) - (this.down('KeyA') || this.down('ArrowLeft') ? 1 : 0);
    let y = (this.down('KeyW') || this.down('ArrowUp') ? 1 : 0) - (this.down('KeyS') || this.down('ArrowDown') ? 1 : 0);
    const p = this._pad();
    if (p) { const dz = (v) => (Math.abs(v) < 0.15 ? 0 : v); x += dz(p.axes[0]); y -= dz(p.axes[1]); }
    x += this.touch.move.x; y += this.touch.move.y;
    return { x: Math.max(-1, Math.min(1, x)), y: Math.max(-1, Math.min(1, y)) };
  }

  /** Look delta in "mouse pixels". */
  lookDelta() {
    let dx = this.mouse.dx, dy = this.mouse.dy;
    const p = this._pad();
    if (p) { const dz = (v) => (Math.abs(v) < 0.12 ? 0 : v); dx += dz(p.axes[2]) * 14; dy += dz(p.axes[3]) * 10; }
    dx += this.touch.look.x; dy += this.touch.look.y; this.touch.look.x = 0; this.touch.look.y = 0;
    return { dx, dy };
  }

  /** Vehicle controls: throttle/brake 0..1, steer -1..1 (right +), handbrake 0..1. */
  driveAxes() {
    let throttle = this.down('KeyW') || this.down('ArrowUp') ? 1 : 0;
    let brake = this.down('KeyS') || this.down('ArrowDown') ? 1 : 0;
    let steer = (this.down('KeyD') || this.down('ArrowRight') ? 1 : 0) - (this.down('KeyA') || this.down('ArrowLeft') ? 1 : 0);
    let handbrake = this.down('Space') ? 1 : 0;
    const p = this._pad();
    if (p) {
      throttle = Math.max(throttle, p.buttons[7]?.value || 0); brake = Math.max(brake, p.buttons[6]?.value || 0);
      if (Math.abs(p.axes[0]) > 0.12) steer = p.axes[0];
      if (p.buttons[0]?.pressed || p.buttons[5]?.pressed) handbrake = 1;
    }
    if (this.touch.buttons.has('gas')) throttle = 1;
    if (this.touch.buttons.has('brake')) brake = 1;
    if (this.touch.move.x) steer = this.touch.move.x;
    return { throttle, brake, steer: Math.max(-1, Math.min(1, steer)), handbrake };
  }

  action(name) {
    const p = this._pad();
    const padHit = (i) => { if (!p) return false; const k = 'pad' + i; const on = !!p.buttons[i]?.pressed; const was = this._padPrev?.[i]; return on && !was && (this.pressed.add(k) || true); };
    switch (name) {
      case 'enter': return this.hit('KeyF') || this.hit('Enter') || padHit(3) || this.touch.buttons.has('enter-tap');
      case 'jump': return this.hit('Space') || padHit(0);
      case 'sprint': return this.down('ShiftLeft') || this.down('ShiftRight') || !!p?.buttons[10]?.pressed || !!p?.buttons[0]?.pressed;
      case 'walk': return this.down('AltLeft') || this.down('KeyC');
      case 'horn': return this.down('KeyH') || this.down('KeyQ') || !!p?.buttons[11]?.pressed;
      case 'camera': return this.hit('KeyV') || padHit(8);
      case 'map': return this.hit('KeyM') || this.hit('Tab');
      case 'pause': return this.hit('Escape') || this.hit('KeyP') || padHit(9);
      case 'reset': return this.hit('KeyR');
      case 'radio': return this.hit('KeyN') || this.hit('Period') || padHit(12);
      case 'mission': return this.hit('KeyE') || padHit(1);
      case 'lights': return this.hit('KeyL');
      case 'siren': return this.hit('KeyB');
      case 'garage': return this.hit('KeyG');
      case 'fly': return this.hit('KeyK');
      case 'admin': return this.hit('KeyO');
      case 'chat': return this.hit('KeyT') || this.hit('KeyY');
      // combat (on foot): 1 fist, 2 pistol, 3 grenade, 4 rifle, 5 sniper, 6 rocket launcher, 7 minigun, 8 shotgun, Q switch,
      // left click / RT fire, right mouse / LT aim, R reload
      case 'weapon1': return this.hit('Digit1') || this.hit('Numpad1');
      case 'weapon2': return this.hit('Digit2') || this.hit('Numpad2');
      case 'weapon3': return this.hit('Digit3') || this.hit('Numpad3');
      case 'weapon4': return this.hit('Digit4') || this.hit('Numpad4');
      case 'weapon5': return this.hit('Digit5') || this.hit('Numpad5');
      case 'weapon6': return this.hit('Digit6') || this.hit('Numpad6');
      case 'weapon7': return this.hit('Digit7') || this.hit('Numpad7');
      case 'weapon8': return this.hit('Digit8') || this.hit('Numpad8');
      case 'weaponNext': return this.hit('KeyQ') || padHit(5);
      case 'fire': return (this.hit('Mouse0') && (this.locked || document.body.classList.contains('touch-on'))) || padHit(7);
      // trigger held down (automatic weapons): mouse button, touch SCHUSS button (keeps 'Mouse0' down) or RT
      case 'fireHeld': return (this.mouse.left && this.locked) || this.down('Mouse0') || (p?.buttons[7]?.value || 0) > 0.4;
      case 'aim': return this.mouse.right || (p?.buttons[6]?.value || 0) > 0.4;
      case 'reload': return this.hit('KeyR') || padHit(2);
      case 'eat': return this.hit('KeyX') || padHit(4); // on foot only (in a car X looks back)
      case 'lookBehind': return this.down('KeyX') || !!p?.buttons[4]?.pressed;
      default: return false;
    }
  }

  /** Call at the end of each frame. */
  endFrame() {
    this.pressed.clear(); this.mouse.dx = 0; this.mouse.dy = 0; this.mouse.wheel = 0;
    this.touch.buttons.delete('enter-tap');
    const p = this._pad();
    if (p) this._padPrev = p.buttons.map((b) => b.pressed);
  }
}
