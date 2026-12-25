// The 68 keys, in reading order: [code, label, firmware position, width in key units, x].
// Positions come from AULA's own configurator (layout "ARM32_HID_68"), which the
// HERO 68 HE and HERO 68 MINI share.
const ROWS = [
  [['Escape', 'Esc', 1], ['Digit1', '1', 15], ['Digit2', '2', 16], ['Digit3', '3', 17], ['Digit4', '4', 18],
    ['Digit5', '5', 19], ['Digit6', '6', 20], ['Digit7', '7', 21], ['Digit8', '8', 22], ['Digit9', '9', 23],
    ['Digit0', '0', 24], ['Minus', '- _', 25], ['Equal', '= +', 26], ['Backspace', 'Backspace', 27, 2], ['Insert', 'Ins', 98]],
  [['Tab', 'Tab', 28, 1.5], ['KeyQ', 'Q', 29], ['KeyW', 'W', 30], ['KeyE', 'E', 31], ['KeyR', 'R', 32], ['KeyT', 'T', 33],
    ['KeyY', 'Y', 34], ['KeyU', 'U', 35], ['KeyI', 'I', 36], ['KeyO', 'O', 37], ['KeyP', 'P', 38],
    ['BracketLeft', '[ {', 39], ['BracketRight', '] }', 40], ['Backslash', '\\', 41, 1.5], ['Delete', 'Del', 99]],
  [['CapsLock', 'Caps', 42, 1.75], ['KeyA', 'A', 43], ['KeyS', 'S', 44], ['KeyD', 'D', 45], ['KeyF', 'F', 46], ['KeyG', 'G', 47],
    ['KeyH', 'H', 48], ['KeyJ', 'J', 49], ['KeyK', 'K', 50], ['KeyL', 'L', 51], ['Semicolon', '; :', 52], ['Quote', '\' "', 53],
    ['Enter', 'Enter', 54, 2.25], ['PageUp', 'Pg Up', 102]],
  [['ShiftLeft', 'L-Shift', 55, 2.25], ['KeyZ', 'Z', 56], ['KeyX', 'X', 57], ['KeyC', 'C', 58], ['KeyV', 'V', 59], ['KeyB', 'B', 60],
    ['KeyN', 'N', 61], ['KeyM', 'M', 62], ['Comma', ', <', 63], ['Period', '. >', 64], ['Slash', '/ ?', 65],
    ['ShiftRight', 'R-Shift', 66, 1.75], ['ArrowUp', '↑', 74], ['PageDown', 'Pg Dn', 103]],
  [['ControlLeft', 'L-Ctrl', 67, 1.25], ['MetaLeft', 'L-Win', 68, 1.25], ['AltLeft', 'L-Alt', 69, 1.25], ['Space', 'Spacebar', 70, 6.25],
    ['AltRight', 'AltGr', 71], ['Fn', 'Fn 1', 72], ['ControlRight', 'R-Ctrl', 73], ['ArrowLeft', '←', 76], ['ArrowDown', '↓', 75], ['ArrowRight', '→', 77]],
];

export const COLS = 16;
export const KEYS = ROWS.flatMap((row, y) => {
  let x = 0;
  return row.map(([code, label, pos, w = 1]) => {
    const key = { code, label, pos, w, x, y, cx: x + w / 2, cy: y + 0.5 };
    x += w;
    return key;
  });
});
export const POSITIONS = KEYS.map(k => k.pos);
export const BY_POS = new Map(KEYS.map(k => [k.pos, k]));
export const BY_CODE = new Map(KEYS.map(k => [k.code, k]));
export const pos = code => BY_CODE.get(code).pos;
