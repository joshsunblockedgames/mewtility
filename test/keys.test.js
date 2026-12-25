import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ACCENTS, contrast, shades } from '../web/accent.js';
import { MODELS } from '../core/models.js';
import { rgb } from '../core/protocol.js';
import { CATALOG, EXTRA_KEYS, FULL_KEYBOARD, matches } from '../core/keycodes.js';

const all = CATALOG.flatMap(([, , items]) => items);
test('the full-size keyboard and the extra keys together offer every function once', () => {
  const shown = [...FULL_KEYBOARD.flatMap(b => b.keys.map(k => [k.name, k.value])), ...EXTRA_KEYS.flatMap(([, items]) => items)];
  const list = l => l.map(([n, v]) => `${n} ${v}`).sort();
  assert.deepEqual(list(shown), list(all));
  assert.equal(FULL_KEYBOARD.reduce((n, b) => n + b.keys.length, 0), 104);
});
test('its keys stay inside their block and do not overlap', () => {
  for (const { cols, keys } of FULL_KEYBOARD) for (const [i, a] of keys.entries()) {
    assert.ok(a.x + a.w <= cols && a.y + a.h <= 6.25, a.name);
    for (const b of keys.slice(i + 1)) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.name} covers ${b.name}`);
  }
});
test('search finds keys by the words people use', () => {
  const find = t => all.filter(([n]) => matches(n, t)).map(([n]) => n);
  assert.deepEqual(find('volume'), ['Mute', 'Vol +', 'Vol -']);
  assert.deepEqual(find('print screen'), ['Prt Sc']);
  assert.deepEqual(find('f13'), ['F13']);
  assert.deepEqual(find('caps lock'), ['Caps']);
  assert.deepEqual(find('zzz'), []);
});
test('any accent colour leaves text readable', () => {
  for (const c of [...ACCENTS.map(([, c]) => c), '#000000', '#0000ff', '#200040', '#808080', '#ffffff']) {
    const s = shades(c);
    assert.ok(contrast(rgb(s['--ink']), rgb('#222426')) >= 4.4, `${c} as text`);
    assert.ok(contrast(rgb(s['--accent']), rgb(s['--onaccent'])) >= 4.4, `text on ${c}`);
  }
  assert.equal(shades(ACCENTS[0][1])['--accent'], ACCENTS[0][1]);
});
test('the app and the web driver know the same keyboards', () => {
  const rust = [...fs.readFileSync(new URL('../native/src/models.rs', import.meta.url), 'utf8').matchAll(/\("(\w+)", "(.+)"\)/g)].map(m => [m[1], m[2]]);
  assert.deepEqual(rust, MODELS.map(m => [m.id, m.name]));
});
