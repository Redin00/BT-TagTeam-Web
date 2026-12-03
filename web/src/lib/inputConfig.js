import { DEFAULT_GAMEPAD_MAP, DEFAULT_KEY_MAP, PS2_PAD } from '@runtime/bt-runtime.js';

const STORAGE_INPUT_KEY = 'bt_web_input_v1';

export const DS2_BUTTONS = [
  { id: 'SQUARE', bit: PS2_PAD.SQUARE, symbol: '□', label: 'Square', action: 'Melee Attack', group: 'face', accent: '#EC4899' },
  { id: 'TRIANGLE', bit: PS2_PAD.TRIANGLE, symbol: '△', label: 'Triangle', action: 'Ki Blast', group: 'face', accent: '#10B981' },
  { id: 'CIRCLE', bit: PS2_PAD.CIRCLE, symbol: '○', label: 'Circle', action: 'Guard / Vanish', group: 'face', accent: '#EF4444' },
  { id: 'CROSS', bit: PS2_PAD.CROSS, symbol: '✕', label: 'Cross', action: 'Dragon Dash / Jump', group: 'face', accent: '#38BDF8' },

  { id: 'L1', bit: PS2_PAD.L1, symbol: 'L1', label: 'L1 Bumper', action: 'Lock-On / Guard Shift', group: 'shoulders', accent: '#F59E0B' },
  { id: 'R1', bit: PS2_PAD.R1, symbol: 'R1', label: 'R1 Bumper', action: 'Step-In / Z-Counter', group: 'shoulders', accent: '#F59E0B' },
  { id: 'L2', bit: PS2_PAD.L2, symbol: 'L2', label: 'L2 Trigger', action: 'Charge Ki / Descend', group: 'shoulders', accent: '#0EA5E9' },
  { id: 'R2', bit: PS2_PAD.R2, symbol: 'R2', label: 'R2 Trigger', action: 'Ascend / Super Mod', group: 'shoulders', accent: '#0EA5E9' },

  { id: 'UP', bit: PS2_PAD.UP, symbol: '↑', label: 'D-Pad Up', action: 'Move / Menu Up', group: 'dpad', accent: '#94A3B8' },
  { id: 'DOWN', bit: PS2_PAD.DOWN, symbol: '↓', label: 'D-Pad Down', action: 'Move / Menu Down', group: 'dpad', accent: '#94A3B8' },
  { id: 'LEFT', bit: PS2_PAD.LEFT, symbol: '←', label: 'D-Pad Left', action: 'Move / Menu Left', group: 'dpad', accent: '#94A3B8' },
  { id: 'RIGHT', bit: PS2_PAD.RIGHT, symbol: '→', label: 'D-Pad Right', action: 'Move / Menu Right', group: 'dpad', accent: '#94A3B8' },

  { id: 'START', bit: PS2_PAD.START, symbol: 'ST', label: 'Start', action: 'Pause / Confirm', group: 'system', accent: '#F59E0B' },
  { id: 'SELECT', bit: PS2_PAD.SELECT, symbol: 'SL', label: 'Select', action: 'Camera / Team Switch', group: 'system', accent: '#94A3B8' },
  { id: 'L3', bit: PS2_PAD.L3, symbol: 'L3', label: 'L3 Stick', action: 'Left Stick Press', group: 'system', accent: '#64748B' },
  { id: 'R3', bit: PS2_PAD.R3, symbol: 'R3', label: 'R3 Stick', action: 'Right Stick Press', group: 'system', accent: '#64748B' },
];

export const KEYBOARD_PRESETS = {
  wasd: {
    name: 'Tactical WASD + IJKL',
    keyMap: { ...DEFAULT_KEY_MAP },
  },
  arcade: {
    name: 'Arrows + ZXC Arcade',
    keyMap: {
      ArrowUp: PS2_PAD.UP,
      ArrowDown: PS2_PAD.DOWN,
      ArrowLeft: PS2_PAD.LEFT,
      ArrowRight: PS2_PAD.RIGHT,
      KeyZ: PS2_PAD.SQUARE,
      KeyX: PS2_PAD.CROSS,
      KeyC: PS2_PAD.CIRCLE,
      KeyS: PS2_PAD.TRIANGLE,
      KeyA: PS2_PAD.L1,
      KeyD: PS2_PAD.R1,
      KeyQ: PS2_PAD.L2,
      KeyE: PS2_PAD.R2,
      Enter: PS2_PAD.START,
      ShiftRight: PS2_PAD.SELECT,
    },
  },
};

export function createDefaultInputProfile() {
  return {
    keyMap: { ...DEFAULT_KEY_MAP },
    gamepadMap: { ...DEFAULT_GAMEPAD_MAP },
    deadzone: 0.1,
  };
}

export function loadInputProfile() {
  const defaults = createDefaultInputProfile();
  try {
    const raw = localStorage.getItem(STORAGE_INPUT_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      keyMap: parsed.keyMap && typeof parsed.keyMap === 'object' ? parsed.keyMap : defaults.keyMap,
      gamepadMap: parsed.gamepadMap && typeof parsed.gamepadMap === 'object' ? parsed.gamepadMap : defaults.gamepadMap,
      deadzone: typeof parsed.deadzone === 'number' ? Math.max(0.02, Math.min(0.45, parsed.deadzone)) : defaults.deadzone,
    };
  } catch {
    return defaults;
  }
}

export function saveInputProfile(profile) {
  try {
    localStorage.setItem(STORAGE_INPUT_KEY, JSON.stringify(profile));
  } catch {
    // Ignore quota errors
  }
}

export function getKeysForBit(keyMap, bit) {
  return Object.entries(keyMap || {})
    .filter(([, b]) => b === bit)
    .map(([code]) => code);
}

export function assignKeyToBit(keyMap, bit, newCode, slotIndex = 0) {
  const next = { ...keyMap };
  // Remove newCode from any existing action first
  delete next[newCode];
  const existingForBit = Object.entries(next)
    .filter(([, b]) => b === bit)
    .map(([code]) => code);

  if (existingForBit[slotIndex]) {
    delete next[existingForBit[slotIndex]];
  }
  next[newCode] = bit;
  return next;
}

export function getGamepadButtonsForBit(gamepadMap, bit) {
  return Object.entries(gamepadMap || {})
    .filter(([, b]) => b === bit)
    .map(([idx]) => Number(idx));
}

export function assignGamepadButtonToBit(gamepadMap, bit, buttonIdx) {
  const next = { ...gamepadMap };
  const idxKey = String(buttonIdx);
  // Remove old assignment on the target bit and clear conflict on target button
  for (const [k, v] of Object.entries(next)) {
    if (v === bit) delete next[k];
  }
  next[idxKey] = bit;
  return next;
}

export function formatKeyCode(code) {
  if (!code) return 'Unbound';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const aliases = {
    ArrowUp: '↑ Up',
    ArrowDown: '↓ Down',
    ArrowLeft: '← Left',
    ArrowRight: '→ Right',
    ShiftLeft: 'L-Shift',
    ShiftRight: 'R-Shift',
    ControlLeft: 'L-Ctrl',
    ControlRight: 'R-Ctrl',
    AltLeft: 'L-Alt',
    AltRight: 'R-Alt',
    Space: 'Space',
    Enter: 'Enter',
    Backspace: 'Backsp',
    Tab: 'Tab',
    Escape: 'Esc',
    Comma: ',',
    Period: '.',
    Slash: '/',
    Semicolon: ';',
  };
  return aliases[code] || code;
}

export function formatGamepadButton(idx) {
  const labels = {
    0: 'B0 (✕ / A)',
    1: 'B1 (○ / B)',
    2: 'B2 (□ / X)',
    3: 'B3 (△ / Y)',
    4: 'B4 (L1 / LB)',
    5: 'B5 (R1 / RB)',
    6: 'B6 (L2 / LT)',
    7: 'B7 (R2 / RT)',
    8: 'B8 (Select / View)',
    9: 'B9 (Start / Menu)',
    10: 'B10 (L3 / LS)',
    11: 'B11 (R3 / RS)',
    12: 'B12 (D-Up)',
    13: 'B13 (D-Down)',
    14: 'B14 (D-Left)',
    15: 'B15 (D-Right)',
  };
  return labels[idx] || `Button ${idx}`;
}
