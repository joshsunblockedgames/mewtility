// Key functions as the keyboard stores them: 32 bits, 0xTTMMKKKK.
//   00 keyboard (MM = modifier mask, KK = HID usage)   01 mouse   02 media   03 macro   0D Fn layer
import { KEYS } from './layout.js';

const kb = usage => usage;
const mod = bit => bit << 16;
const media = usage => (0x02000000 | usage) >>> 0;
export const NONE = 0;
export const FN1 = 0x0d000000;
export const FN2 = 0x0d010000;

const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((c, i) => [c, kb(4 + i)]);
const digits = '1234567890'.split('').map((c, i) => [c, kb(0x1e + i)]);
const fkeys = Array.from({ length: 24 }, (_, i) => ['F' + (i + 1), kb(i < 12 ? 0x3a + i : 0x68 + i - 12)]);

export const CATALOG = [
  ['Basic Characters', 'A', [...letters, ...digits, ['- _', 0x2d], ['= +', 0x2e], ['[ {', 0x2f], ['] }', 0x30], ['\\', 0x31],
    ['; :', 0x33], ['\' "', 0x34], ['` ~', 0x35], [', <', 0x36], ['. >', 0x37], ['/ ?', 0x38], ['ISO \\', 0x64]]],
  ['Extended Characters', '#', [['Esc', 0x29], ['Tab', 0x2b], ['Caps', 0x39], ['Enter', 0x28], ['Backspace', 0x2a], ['Spacebar', 0x2c],
    ['L-Shift', mod(0x02)], ['R-Shift', mod(0x20)], ['L-Ctrl', mod(0x01)], ['R-Ctrl', mod(0x10)], ['L-Alt', mod(0x04)], ['AltGr', mod(0x40)],
    ['L-Win', mod(0x08)], ['R-Win', mod(0x80)], ['Menu', 0x65], ['Ins', 0x49], ['Del', 0x4c], ['Home', 0x4a], ['End', 0x4d],
    ['Pg Up', 0x4b], ['Pg Dn', 0x4e], ['↑', 0x52], ['↓', 0x51], ['←', 0x50], ['→', 0x4f], ['Prt Sc', 0x46], ['Scr Lk', 0x47], ['Pause', 0x48],
    ['Num Lk', 0x53], ['Num /', 0x54], ['Num *', 0x55], ['Num -', 0x56], ['Num +', 0x57], ['Num Ent', 0x58],
    ...Array.from({ length: 9 }, (_, i) => ['Num ' + (i + 1), 0x59 + i]), ['Num 0', 0x62], ['Num .', 0x63]]],
  ['Functions', 'F', [...fkeys, ['Fn 1', FN1], ['Fn 2', FN2], ['Nothing', NONE]]],
  ['Media and Audio control', '♪', [['Play', media(0xcd)], ['Stop', media(0xb7)], ['Previous', media(0xb6)], ['Next', media(0xb5)],
    ['Mute', media(0xe2)], ['Vol +', media(0xe9)], ['Vol -', media(0xea)], ['Bright +', media(0x6f)], ['Bright -', media(0x70)],
    ['Calc', media(0x192)], ['My PC', media(0x194)], ['Mail', media(0x18a)], ['Browser', media(0x223)]]],
  ['Mouse', '◧', [['Left', 0x01010100], ['Right', 0x01020100], ['Middle', 0x01030100], ['Back', 0x01040100], ['Forward', 0x01050100]]],
];
const CODES = new Map(CATALOG.flatMap(([, , items]) => items));
// A full-size keyboard to pick functions from, in three blocks. Each row lists catalogue names as
// [name, width, height, shorter label]; a bare number is a gap.
const row = (y, list) => { let x = 0; return list.flatMap(i => { if (typeof i === 'number') { x += i; return []; } const [name, w = 1, h = 1, label = name] = [].concat(i); x += w; return [{ name, label, value: CODES.get(name), x: x - w, y, w, h }]; }); };
const block = (cols, rows) => ({ cols, keys: rows.flatMap((l, i) => row(i ? i + 0.25 : 0, l)) });
const pad = n => ['Num ' + n, 1, 1, n];
export const FULL_KEYBOARD = [
  block(15, [
    ['Esc', 1, 'F1', 'F2', 'F3', 'F4', 0.5, 'F5', 'F6', 'F7', 'F8', 0.5, 'F9', 'F10', 'F11', 'F12'],
    ['` ~', ...'1234567890', '- _', '= +', ['Backspace', 2]],
    [['Tab', 1.5], ...'QWERTYUIOP', '[ {', '] }', ['\\', 1.5]],
    [['Caps', 1.75], ...'ASDFGHJKL', '; :', '\' "', ['Enter', 2.25]],
    [['L-Shift', 2.25], ...'ZXCVBNM', ', <', '. >', '/ ?', ['R-Shift', 2.75]],
    [['L-Ctrl', 1.25], ['L-Win', 1.25], ['L-Alt', 1.25], ['Spacebar', 6.25], ['AltGr', 1.25], ['R-Win', 1.25], ['Menu', 1.25], ['R-Ctrl', 1.25]],
  ]),
  block(3, [['Prt Sc', 'Scr Lk', 'Pause'], ['Ins', 'Home', 'Pg Up'], ['Del', 'End', 'Pg Dn'], [], [1, '↑'], ['←', '↓', '→']]),
  block(4, [[], ['Num Lk', ['Num /', 1, 1, '/'], ['Num *', 1, 1, '*'], ['Num -', 1, 1, '-']], [pad('7'), pad('8'), pad('9'), ['Num +', 1, 2, '+']], [pad('4'), pad('5'), pad('6')],
    [pad('1'), pad('2'), pad('3'), ['Num Ent', 1, 2, 'Enter']], [['Num 0', 2, 1, '0'], pad('.')]]),
];
/** What a full-size keyboard does not have. Macros are added where this is shown. */
export const EXTRA_KEYS = [['Extra', [...fkeys.slice(12), ['ISO \\', CODES.get('ISO \\')], ['Fn 1', FN1], ['Fn 2', FN2], ['Nothing', NONE]]], ['Media', CATALOG[3][2]], ['Mouse', CATALOG[4][2]]];
/** Other words people search for. */
const WORDS = {
  Esc: 'escape', Caps: 'caps lock', Spacebar: 'space', Ins: 'insert', Del: 'delete', 'Pg Up': 'page up', 'Pg Dn': 'page down', '↑': 'up arrow', '↓': 'down arrow', '←': 'left arrow', '→': 'right arrow',
  'Prt Sc': 'print screen screenshot', 'Scr Lk': 'scroll lock', 'Num Lk': 'number lock', 'Num Ent': 'numpad enter', 'L-Win': 'windows left', 'R-Win': 'windows right', 'L-Ctrl': 'control left', 'R-Ctrl': 'control right', 'L-Shift': 'left', 'R-Shift': 'right',
  AltGr: 'right alt', 'L-Alt': 'left', Menu: 'context', '- _': 'minus dash underscore', '= +': 'equals plus', '[ {': 'bracket', '] }': 'bracket', '\\': 'backslash', '; :': 'semicolon colon', '\' "': 'quote apostrophe', '` ~': 'backtick grave tilde', ', <': 'comma', '. >': 'period dot full stop', '/ ?': 'slash question',
  Play: 'pause music', Stop: 'music', Previous: 'track song', Next: 'track song', Mute: 'sound volume', 'Vol +': 'volume up louder', 'Vol -': 'volume down quieter', 'Bright +': 'brightness up screen', 'Bright -': 'brightness down screen', Calc: 'calculator', 'My PC': 'computer explorer', Mail: 'email', Browser: 'web internet home',
  Left: 'click mouse button', Right: 'click mouse button', Middle: 'click mouse button wheel', Back: 'mouse button 4', Forward: 'mouse button 5', Nothing: 'none off disable empty', 'Fn 1': 'function layer', 'Fn 2': 'function layer',
};
export const matches = (name, find) => `${name} ${WORDS[name] ?? ''}`.toLowerCase().includes(find);
const NAMES = new Map(CATALOG.flatMap(([, , items]) => items.map(([n, v]) => [v >>> 0, n])));

export function keyName(value) {
  value = value >>> 0;
  if (value === 0) return '';
  if (NAMES.has(value)) return NAMES.get(value);
  if (value >>> 24 === 3) return 'Macro ' + ((value & 0xff) + 1);
  if (value >>> 24 === 0 && value >>> 16) {
    const mods = ['Ctrl', 'Shift', 'Alt', 'Win', 'R-Ctrl', 'R-Shift', 'AltGr', 'R-Win'].filter((_, i) => (value >>> 16) & (1 << i));
    const base = NAMES.get(value & 0xffff);
    return [...mods, ...(base ? [base] : [])].join('+');
  }
  return '0x' + value.toString(16).padStart(8, '0');
}

const BASE = {
  Escape: 0x29, Minus: 0x2d, Equal: 0x2e, Backspace: 0x2a, Insert: 0x49, Tab: 0x2b, BracketLeft: 0x2f, BracketRight: 0x30, Backslash: 0x31,
  Delete: 0x4c, CapsLock: 0x39, Semicolon: 0x33, Quote: 0x34, Enter: 0x28, PageUp: 0x4b, ShiftLeft: mod(2), Comma: 0x36, Period: 0x37,
  Slash: 0x38, ShiftRight: mod(0x20), ArrowUp: 0x52, PageDown: 0x4e, ControlLeft: mod(1), MetaLeft: mod(8), AltLeft: mod(4), Space: 0x2c,
  AltRight: mod(0x40), Fn: FN1, ControlRight: mod(0x10), ArrowLeft: 0x50, ArrowDown: 0x51, ArrowRight: 0x4f,
};
export function usageFor(code) {
  if (code.startsWith('Key')) return 4 + code.charCodeAt(3) - 65;
  if (code.startsWith('Digit')) return 0x1e + ((+code[5] + 9) % 10);
  return BASE[code];
}
const FN_LAYER = {
  Digit1: 0x3a, Digit2: 0x3b, Digit3: 0x3c, Digit4: 0x3d, Digit5: 0x3e, Digit6: 0x3f, Digit7: 0x40, Digit8: 0x41, Digit9: 0x42, Digit0: 0x43,
  Minus: 0x44, Equal: 0x45, Escape: 0x35, KeyP: 0x47, BracketLeft: 0x4a, BracketRight: 0x4d, Semicolon: 0x46, Quote: 0x48,
};
export const DEFAULT_KEYMAP = [
  Object.fromEntries(KEYS.map(k => [k.pos, usageFor(k.code)])),
  Object.fromEntries(KEYS.map(k => [k.pos, FN_LAYER[k.code] ?? usageFor(k.code)])),
  Object.fromEntries(KEYS.map(k => [k.pos, usageFor(k.code)])),
];

// Layout presets, as on Wootility's Remap page. Only the letter block changes.
const FROM = "QWERTYUIOP[]ASDFGHJKL;'ZXCVBNM,./-=";
const TO = {
  Dvorak: "',.PYFGCRL/=AOEUIDHTNS-;QJKXBMWVZ[]",
  Colemak: "QWFPGJLUY;[]ARSTDHNEIO'ZXCVBKM,./-=",
  Workman: "QDRWBJFUP;[]ASHTGYNEOI'ZXMCVKL,./-=",
  1337: "QW3R7YUIOP[]45DF6HJKL;'ZXCVBNM,./-=",
  ABC: "ABCDEFGHIJ[]KLMNOPQRS;'TUVWXYZ,./-=",
};
const CH = { '[': 0x2f, ']': 0x30, ';': 0x33, "'": 0x34, ',': 0x36, '.': 0x37, '/': 0x38, '-': 0x2d, '=': 0x2e };
const usage = c => CH[c] ?? (/\d/.test(c) ? 0x1e + ((+c + 9) % 10) : 4 + c.charCodeAt(0) - 65);
export const LAYOUT_ORDER = ['Default', 'Function', 'Dvorak', 'Colemak', 'Workman', '1337', 'ABC'];
export const LAYOUT_PRESETS = {
  Default: () => ({ ...DEFAULT_KEYMAP[0] }),
  Function: () => ({ ...DEFAULT_KEYMAP[1] }),
  ...Object.fromEntries(Object.entries(TO).map(([name, to]) => [name, () => {
    const swap = new Map([...FROM].map((c, i) => [usage(c), usage(to[i])]));
    return Object.fromEntries(Object.entries(DEFAULT_KEYMAP[0]).map(([p, v]) => [p, swap.get(v) ?? v]));
  }])),
};
