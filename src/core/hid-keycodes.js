/**
 * Standard USB HID Usage Tables (Keyboard/Keypad Page 0x07 & Mouse Button Bitmasks)
 * Shared between Browser WebHID UI, Protocol Compilers, and Node CLI.
 */

export const HID_KEYCODES = Object.freeze({
  // Letters
  A: 0x04, B: 0x05, C: 0x06, D: 0x07, E: 0x08, F: 0x09, G: 0x0a, H: 0x0b,
  I: 0x0c, J: 0x0d, K: 0x0e, L: 0x0f, M: 0x10, N: 0x11, O: 0x12, P: 0x13,
  Q: 0x14, R: 0x15, S: 0x16, T: 0x17, U: 0x18, V: 0x19, W: 0x1a, X: 0x1b,
  Y: 0x1c, Z: 0x1d,
  // Digits
  '1': 0x1e, '2': 0x1f, '3': 0x20, '4': 0x21, '5': 0x22,
  '6': 0x23, '7': 0x24, '8': 0x25, '9': 0x26, '0': 0x27,
  // Control & Whitespace
  Enter: 0x28, Escape: 0x29, Backspace: 0x2a, Tab: 0x2b, Space: 0x2c,
  Minus: 0x2d, Equal: 0x2e, BracketLeft: 0x2f, BracketRight: 0x30,
  Backslash: 0x31, Semicolon: 0x33, Quote: 0x34, Backquote: 0x35,
  Comma: 0x36, Period: 0x37, Slash: 0x38, CapsLock: 0x39,
  // Function keys
  F1: 0x3a, F2: 0x3b, F3: 0x3c, F4: 0x3d, F5: 0x3e, F6: 0x3f,
  F7: 0x40, F8: 0x41, F9: 0x42, F10: 0x43, F11: 0x44, F12: 0x45,
  // Navigation
  PrintScreen: 0x46, ScrollLock: 0x47, Pause: 0x48, Insert: 0x49,
  Home: 0x4a, PageUp: 0x4b, Delete: 0x4c, End: 0x4d, PageDown: 0x4e,
  ArrowRight: 0x4f, ArrowLeft: 0x50, ArrowDown: 0x51, ArrowUp: 0x52,
  // Numpad
  NumLock: 0x53, NumpadDivide: 0x54, NumpadMultiply: 0x55, NumpadSubtract: 0x56,
  NumpadAdd: 0x57, NumpadEnter: 0x58,
  Numpad1: 0x59, Numpad2: 0x5a, Numpad3: 0x5b, Numpad4: 0x5c, Numpad5: 0x5d,
  Numpad6: 0x5e, Numpad7: 0x5f, Numpad8: 0x60, Numpad9: 0x61, Numpad0: 0x62,
  NumpadDecimal: 0x63,
  // Modifiers
  LCtrl: 0xe0, LShift: 0xe1, LAlt: 0xe2, LWin: 0xe3,
  RCtrl: 0xe4, RShift: 0xe5, RAlt: 0xe6, RWin: 0xe7,
});

// Aliases mapping browser KeyboardEvent.code or common shorthand to canonical key name
const KEY_ALIASES = Object.freeze({
  KeyA: 'A', KeyB: 'B', KeyC: 'C', KeyD: 'D', KeyE: 'E', KeyF: 'F', KeyG: 'G', KeyH: 'H',
  KeyI: 'I', KeyJ: 'J', KeyK: 'K', KeyL: 'L', KeyM: 'M', KeyN: 'N', KeyO: 'O', KeyP: 'P',
  KeyQ: 'Q', KeyR: 'R', KeyS: 'S', KeyT: 'T', KeyU: 'U', KeyV: 'V', KeyW: 'W', KeyX: 'X',
  KeyY: 'Y', KeyZ: 'Z',
  Digit1: '1', Digit2: '2', Digit3: '3', Digit4: '4', Digit5: '5',
  Digit6: '6', Digit7: '7', Digit8: '8', Digit9: '9', Digit0: '0',
  ControlLeft: 'LCtrl', ControlRight: 'RCtrl', Ctrl: 'LCtrl',
  ShiftLeft: 'LShift', ShiftRight: 'RShift', Shift: 'LShift',
  AltLeft: 'LAlt', AltRight: 'RAlt', Alt: 'LAlt',
  MetaLeft: 'LWin', MetaRight: 'RWin', Win: 'LWin', Super: 'LWin',
  Esc: 'Escape', Return: 'Enter', Del: 'Delete', Ins: 'Insert',
  Left: 'ArrowLeft', Right: 'ArrowRight', Up: 'ArrowUp', Down: 'ArrowDown',
  ' ': 'Space',
});

export const CODE_TO_KEY = Object.freeze(
  Object.fromEntries(Object.entries(HID_KEYCODES).map(([k, v]) => [v, k]))
);

export const MOUSE_BUTTONS = Object.freeze({
  left: { id: 1, bitmask: 0x01, label: '鼠标左键 (LMB)' },
  right: { id: 2, bitmask: 0x02, label: '鼠标右键 (RMB)' },
  middle: { id: 3, bitmask: 0x04, label: '鼠标中键 (MMB)' },
  back: { id: 4, bitmask: 0x08, label: '侧键后退 (X1 / Mouse4)' },
  forward: { id: 5, bitmask: 0x10, label: '侧键前进 (X2 / Mouse5)' },
});

export const TRIGGER_BUTTONS = Object.freeze([
  { id: 'left', hwIndex: 0, label: '左键 (Button 1)' },
  { id: 'right', hwIndex: 1, label: '右键 (Button 2)' },
  { id: 'middle', hwIndex: 2, label: '中键 (Button 3)' },
  { id: 'back', hwIndex: 3, label: '后退侧键 (Button 4 / X1)' },
  { id: 'forward', hwIndex: 4, label: '前进侧键 (Button 5 / X2)' },
  { id: 'dpi_plus', hwIndex: 5, label: 'DPI+ 键 (Button 6)' },
  { id: 'dpi_minus', hwIndex: 6, label: 'DPI- 键 (Button 7)' },
  { id: 'sniper', hwIndex: 7, label: '火力/狙击键 (Button 8)' },
]);

export function normalizeKeyName(input) {
  if (typeof input === 'number') {
    return CODE_TO_KEY[input] || null;
  }
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  if (HID_KEYCODES[raw] !== undefined) return raw;
  if (KEY_ALIASES[raw] !== undefined) return KEY_ALIASES[raw];
  const upper = raw.toUpperCase();
  if (HID_KEYCODES[upper] !== undefined) return upper;
  const found = Object.keys(HID_KEYCODES).find((k) => k.toLowerCase() === raw.toLowerCase());
  return found || null;
}

export function keyNameToHidUsage(name) {
  const canonical = normalizeKeyName(name);
  if (!canonical) {
    throw new Error(`Unsupported HID key name: "${name}"`);
  }
  return HID_KEYCODES[canonical];
}

export function hidUsageToKeyName(code) {
  return CODE_TO_KEY[code] || `HID_0x${Number(code).toString(16).padStart(2, '0').toUpperCase()}`;
}

export function normalizeMouseButton(input) {
  const raw = String(input ?? '').trim().toLowerCase();
  const aliasMap = {
    '1': 'left', lmb: 'left', mouse1: 'left', left: 'left',
    '2': 'right', rmb: 'right', mouse2: 'right', right: 'right',
    '3': 'middle', mmb: 'middle', mouse3: 'middle', middle: 'middle',
    '4': 'back', x1: 'back', mouse4: 'back', side1: 'back', back: 'back',
    '5': 'forward', x2: 'forward', mouse5: 'forward', side2: 'forward', forward: 'forward',
  };
  return aliasMap[raw] || null;
}

export function mouseButtonToBitmask(button) {
  const norm = normalizeMouseButton(button);
  if (!norm || !MOUSE_BUTTONS[norm]) {
    throw new Error(`Unsupported mouse button: "${button}"`);
  }
  return MOUSE_BUTTONS[norm].bitmask;
}

export function bitmaskToMouseButton(mask) {
  for (const [name, info] of Object.entries(MOUSE_BUTTONS)) {
    if (info.bitmask === mask) return name;
  }
  return `btn_0x${Number(mask).toString(16)}`;
}
