// Dynamic Keystroke bindings. The editor thinks in spans: at each of the four stages (press,
// bottom out, lift, release) a binding does nothing, taps, or is held for 1 to 3 stages.
// The keyboard stores one byte per stage: 2 = press here, 4 = keep held, 8 = let go after.
// The conversion is the one in AULA's own editor.
export const TAP = 'tap';
export function spansToSteps(spans) {
  const out = [0, 0, 0, 0];
  spans.forEach((s, i) => {
    if (s === TAP) out[i] |= 10;
    else for (let n = 0; n < s; n++) out[i + n] |= 4 | (n === 0 ? 2 : 0) | (n === s - 1 ? 8 : 0);
  });
  return out;
}
export function stepsToSpans(steps) {
  const out = [0, 0, 0, 0];
  for (let i = 0; i < 4; i++) {
    if (!(steps[i] & 2)) continue;
    if (!(steps[i] & 4)) { out[i] = TAP; continue; }
    let n = 1;
    while (!(steps[i + n - 1] & 8) && i + n < 4) n++;
    out[i] = n;
  }
  return out;
}
/** Sets the span starting at `stage`, clearing whatever it now covers. */
export function setSpan(spans, stage, value) {
  const len = value === TAP ? 1 : value;
  const out = spans.map((s, i) => {
    const l = s === TAP ? 1 : s;
    if (i < stage && i + l > stage) return stage - i; // an earlier hold now ends where this one starts
    return i >= stage && i < stage + Math.max(1, len) ? 0 : s;
  });
  out[stage] = value;
  return out;
}
