/** On-screen controls for phones and tablets (joystick, look area, buttons). */
export class TouchControls {
  constructor(game) {
    this.game = game;
    const input = game.input;
    const root = document.createElement('div'); root.id = 'touch';
    root.innerHTML = `
      <div class="look"></div>
      <div class="stick"><i></i></div>
      <div class="tbtn" data-b="enter" style="right:24px;bottom:210px">EIN/<br>AUS</div>
      <div class="tbtn" data-b="jump" style="right:120px;bottom:120px">SPRUNG<br>/HB</div>
      <div class="tbtn" data-b="gas" style="right:24px;bottom:110px;background:rgba(80,255,140,.18)">GAS</div>
      <div class="tbtn" data-b="brake" style="right:24px;bottom:24px;background:rgba(255,80,80,.18)">BREMSE</div>
      <div class="tbtn" data-b="sprint" style="right:120px;bottom:24px">SPRINT</div>
      <div class="tbtn" data-b="horn" style="right:216px;bottom:24px">HUPE</div>
      <div class="tbtn" data-b="mission" style="right:120px;bottom:210px">E</div>
      <div class="tbtn" data-b="map" style="left:16px;top:16px;width:54px;height:54px">KARTE</div>
      <div class="tbtn" data-b="pause" style="left:80px;top:16px;width:54px;height:54px">II</div>
      <div class="tbtn" data-b="chat" style="left:144px;top:16px;width:54px;height:54px">CHAT</div>
      <div class="tbtn" data-b="fire" style="right:216px;bottom:120px;background:rgba(255,160,60,.22)">SCHUSS<br>/SCHLAG</div>
      <div class="tbtn" data-b="weapon" style="right:216px;bottom:210px">WAFFE</div>
      <div class="tbtn" data-b="garage" style="left:208px;top:16px;width:54px;height:54px">GAR.</div>
      <div class="tbtn" data-b="view" style="left:272px;top:16px;width:54px;height:54px;font-size:10px">SICHT</div>
      <div class="tbtn" data-b="eat" style="left:336px;top:16px;width:54px;height:54px;font-size:10px;display:none;background:rgba(140,255,107,.2)">ESSEN</div>
      <div class="tbtn adm" data-b="fly" style="left:400px;top:16px;width:54px;height:54px;display:none">FLUG</div>
      <div class="tbtn adm" data-b="admin" style="left:464px;top:16px;width:54px;height:54px;display:none">ADMIN</div>`;
    document.getElementById('ui-root').appendChild(root);
    this.root = root;
    const stick = root.querySelector('.stick'), knob = stick.querySelector('i');
    let sid = null, sx = 0, sy = 0;
    stick.addEventListener('pointerdown', (e) => { sid = e.pointerId; const r = stick.getBoundingClientRect(); sx = r.left + r.width / 2; sy = r.top + r.height / 2; stick.setPointerCapture(sid); move(e); });
    const move = (e) => {
      if (e.pointerId !== sid) return;
      let dx = (e.clientX - sx) / 55, dy = (e.clientY - sy) / 55;
      const l = Math.hypot(dx, dy); if (l > 1) { dx /= l; dy /= l; }
      input.touch.move.x = dx; input.touch.move.y = -dy;
      knob.style.transform = `translate(${dx * 45}px, ${dy * 45}px)`;
    };
    stick.addEventListener('pointermove', move);
    const end = (e) => { if (e.pointerId !== sid) return; sid = null; input.touch.move.x = 0; input.touch.move.y = 0; knob.style.transform = ''; };
    stick.addEventListener('pointerup', end); stick.addEventListener('pointercancel', end);
    // look area
    const look = root.querySelector('.look'); let lid = null, lx = 0, ly = 0;
    look.addEventListener('pointerdown', (e) => { lid = e.pointerId; lx = e.clientX; ly = e.clientY; look.setPointerCapture(lid); });
    look.addEventListener('pointermove', (e) => { if (e.pointerId !== lid) return; input.touch.look.x += (e.clientX - lx) * 1.6; input.touch.look.y += (e.clientY - ly) * 1.6; lx = e.clientX; ly = e.clientY; });
    const lend = (e) => { if (e.pointerId === lid) lid = null; };
    look.addEventListener('pointerup', lend); look.addEventListener('pointercancel', lend);
    // buttons
    const codes = this.codes = { enter: 'KeyF', jump: 'Space', sprint: 'ShiftLeft', horn: 'KeyH', mission: 'KeyE', map: 'KeyM', pause: 'Escape', chat: 'KeyT', fire: 'Mouse0', weapon: 'KeyQ', garage: 'KeyG', view: 'KeyV', eat: 'KeyX', fly: 'KeyK', admin: 'KeyO' };
    root.querySelectorAll('[data-b]').forEach((b) => {
      const k = b.dataset.b;
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault(); b.style.filter = 'brightness(1.8)';
        if (k === 'gas' || k === 'brake') input.touch.buttons.add(k);
        else if (codes[k]) { input.keys.add(codes[k]); input.pressed.add(codes[k]); }
        game.audio.start(); game.dialogue?.voice.unlock();
      });
      const up = () => { b.style.filter = ''; input.touch.buttons.delete(k); if (codes[k]) input.keys.delete(codes[k]); };
      b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('pointerleave', up);
    });
  }
  /** Admin buttons only for admin accounts (fly: SPRUNG = up, SPRINT = down). */
  setAdmin(on) { this.root.querySelectorAll('.adm').forEach((b) => { b.style.display = on ? '' : 'none'; }); }
  show(v) {
    this.root.style.display = v ? '' : 'none';
    // a button or the stick may have been held while the controls were hidden: nothing may stay pressed
    if (v) { this.root.querySelectorAll('[data-b]').forEach((b) => { b.style.filter = ''; }); this.root.querySelector('.stick i').style.transform = ''; }
    const inp = this.game.input, t = inp.touch; t.move.x = 0; t.move.y = 0; t.buttons.clear();
    for (const c of Object.values(this.codes || {})) inp.keys.delete(c);
  }
}
