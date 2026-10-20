// Keyboard/mouse -> the browser core's existing pad ABI. The custom C++ bridge
// translates that ABI into an emulated Wii Classic Controller, not a GC pad.
const BINDINGS = Object.freeze({Enter:0,Space:0,ControlLeft:1,ControlRight:1,KeyR:2,
  KeyQ:3,Escape:4,KeyV:7,ArrowUp:8,ArrowDown:9,ArrowLeft:10,ArrowRight:11});
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(n) ? n : 0));
const axis = value => Math.round(128 + clamp(value,-1,1)*127);
export function makeWiiPadState(keys, mouse = {}) {
  let mask = 0;
  for (const [key,bit] of Object.entries(BINDINGS)) if (keys.has(key)) mask |= 1 << bit;
  if (mouse.fire) mask |= 1 << 6; // ZR
  if (mouse.ads) mask |= 1 << 5; // ZL
  const x = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
  const y = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
  const length = Math.max(1,Math.hypot(x,y));
  return {mask, stickX:axis(x/length),stickY:axis(y/length),
    cStickX:axis((mouse.x || 0) + Number(keys.has('KeyL')) - Number(keys.has('KeyJ'))),
    cStickY:axis(-(mouse.y || 0) + Number(keys.has('KeyI')) - Number(keys.has('KeyK'))),
    triggerLeft:keys.has('KeyZ') ? 255:0,triggerRight:keys.has('KeyX') ? 255:0,
    analogA:(mask&1)?255:0,analogB:(mask&2)?255:0};
}

export function attachWiiControls(canvas, send, report = () => {}) {
  const keys = new Set(), mouse = {x:0,y:0,fire:false,ads:false};
  const abort = new AbortController();
  let dragging = false, lastMouse = 0, frame;
  const on = (target,event,fn) => target.addEventListener(event,fn,{signal:abort.signal});
  const reset = () => {
    keys.clear(); Object.assign(mouse,{x:0,y:0,fire:false,ads:false}); dragging=false;
    send(makeWiiPadState(keys,mouse));
  };
  const editable = el => el?.matches('input,select,textarea,[contenteditable="true"]');
  on(document,'keydown',e=>{
    if(editable(e.target))return;
    if(e.code in BINDINGS || ['KeyW','KeyA','KeyS','KeyD','KeyI','KeyJ','KeyK','KeyL','KeyZ','KeyX'].includes(e.code)) {
      e.preventDefault(); keys.add(e.code);
    }
  });
  on(document,'keyup',e=>keys.delete(e.code));
  on(canvas,'contextmenu',e=>e.preventDefault());
  on(canvas,'mousedown',e=>{
    dragging=true; canvas.focus();
    if(e.button===0)mouse.fire=true;
    if(e.button===2)mouse.ads=true;
    if(document.pointerLockElement!==canvas) {
      try { canvas.requestPointerLock()?.catch(()=>report('Pointer capture unavailable: drag to aim, or use I/J/K/L.')); }
      catch { report('Drag to aim, or use I/J/K/L.'); }
    }
  });
  on(window,'mouseup',e=>{
    if(e.button===0)mouse.fire=false;
    if(e.button===2)mouse.ads=false;
    dragging=mouse.fire||mouse.ads;
  });
  on(document,'mousemove',e=>{
    if(document.pointerLockElement!==canvas && !dragging)return;
    mouse.x=clamp(mouse.x+e.movementX*.035,-1,1);
    mouse.y=clamp(mouse.y+e.movementY*.035,-1,1); lastMouse=performance.now();
  });
  on(window,'blur',reset);
  on(document,'visibilitychange',()=>{if(document.hidden)reset();});
  on(document,'pointerlockchange',()=>{if(document.pointerLockElement!==canvas)reset();});
  canvas.tabIndex=0;
  function tick(now){
    if(now-lastMouse>45){mouse.x=0;mouse.y=0;}
    send(makeWiiPadState(keys,mouse)); frame=requestAnimationFrame(tick);
  }
  frame=requestAnimationFrame(tick);
  report('Experimental Classic bridge: Enter/Space=A · WASD=move · mouse/IJKL=look · R=X · Q=Y · click=ZR · right click=ZL · Esc=+');
  return ()=>{cancelAnimationFrame(frame);abort.abort();reset();};
}
