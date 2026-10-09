const EDGE_BUTTONS = Object.freeze([[0, 'confirm'], [1, 'back'], [2, 'pickup'], [4, 'previous-tab'], [5, 'next-tab'], [8, 'select'], [9, 'start']]);
const DIRECTIONS = Object.freeze(['left', 'right', 'up', 'down']);
const ENTER = .55, RELEASE = .35, FIRST_REPEAT = 320, REPEAT = 120;

function snapshot(pad) {
  if (!pad || pad.connected !== true || pad.mapping !== 'standard' || !Number.isInteger(pad.index) || pad.index < 0 || typeof pad.id !== 'string'
    || !Array.isArray(pad.axes) || pad.axes.length < 2 || !Array.isArray(pad.buttons) || pad.buttons.length < 16) return null;
  const axes = Array.from(pad.axes).slice(0, 2), buttons = Array.from(pad.buttons);
  if (axes.some(value => typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1)) return null;
  if (buttons.some(button => !button || typeof button.pressed !== 'boolean' || typeof button.value !== 'number' || !Number.isFinite(button.value) || button.value < 0 || button.value > 1)) return null;
  return { key: `${pad.index}:${pad.id}`, axes, buttons: buttons.map(button => button.pressed || button.value >= .5) };
}
function stickDirection(value, previous) {
  if (value >= ENTER) return 1;
  if (value <= -ENTER) return -1;
  if (previous === 1 && value > RELEASE) return 1;
  if (previous === -1 && value < -RELEASE) return -1;
  return 0;
}

// Pure sampling only: DOM focus, tab selection and browser polling are owned by
// the menu. Reconnect/reset always waits for neutral before accepting input.
export class MenuPadInput {
  constructor() { this.reset(); }
  reset() {
    this.key = null; this.armed = false; this.lastNow = null;
    this.stick = [0, 0]; this.heldEdges = new Set(); this.repeats = new Map();
  }
  sample(pad, now) {
    const state = snapshot(pad);
    if (!state || typeof now !== 'number' || !Number.isFinite(now) || now < 0) { this.reset(); return []; }
    if (this.lastNow !== null && now < this.lastNow) this.reset();
    if (state.key !== this.key) { this.reset(); this.key = state.key; }
    this.lastNow = now;
    if (!this.armed) {
      if (state.axes.every(value => Math.abs(value) <= RELEASE) && state.buttons.every(pressed => !pressed)) this.armed = true;
      return [];
    }

    this.stick = state.axes.map((value, index) => stickDirection(value, this.stick[index]));
    const [up, down, left, right] = [12, 13, 14, 15].map(index => state.buttons[index]);
    const horizontal = left && right ? 0 : left ? -1 : right ? 1 : this.stick[0];
    const vertical = up && down ? 0 : up ? -1 : down ? 1 : this.stick[1];
    const heldDirections = new Set([horizontal === -1 && 'left', horizontal === 1 && 'right', vertical === -1 && 'up', vertical === 1 && 'down'].filter(Boolean));
    const actions = [];
    for (const direction of DIRECTIONS) {
      if (!heldDirections.has(direction)) { this.repeats.delete(direction); continue; }
      if (!this.repeats.has(direction)) {
        actions.push(direction); this.repeats.set(direction, now + FIRST_REPEAT);
      } else if (now >= this.repeats.get(direction)) {
        // Never replay a backlog of repeats after a suspended browser tab.
        actions.push(direction); this.repeats.set(direction, now + REPEAT);
      }
    }
    const heldEdges = new Set();
    for (const [index, action] of EDGE_BUTTONS) if (state.buttons[index]) {
      heldEdges.add(action);
      if (!this.heldEdges.has(action)) actions.push(action);
    }
    this.heldEdges = heldEdges;
    return actions;
  }
}
