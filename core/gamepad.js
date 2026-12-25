// Turns key travel into an Xbox controller report.
export const BUTTONS = {
  Up: 0x0001, Down: 0x0002, Left: 0x0004, Right: 0x0008, Start: 0x0010, Back: 0x0020, L3: 0x0040, R3: 0x0080,
  LB: 0x0100, RB: 0x0200, Guide: 0x0400, A: 0x1000, B: 0x2000, X: 0x4000, Y: 0x8000,
};
export const AXES = ['LS↑', 'LS↓', 'LS←', 'LS→', 'RS↑', 'RS↓', 'RS←', 'RS→', 'LT', 'RT'];
export const PAD_INPUTS = ['A', 'B', 'X', 'Y', 'Start', 'Back', 'Guide', 'Up', 'Down', 'Left', 'Right', ...AXES.slice(0, 4), 'L3', ...AXES.slice(4, 8), 'R3', 'LB', 'LT', 'RB', 'RT'];

/** Travel in mm to 0..1, through the range and the response curve. */
export function response(g, mm) {
  const v = Math.min(1, Math.max(0, (mm - g.start) / Math.max(0.1, g.full - g.start)));
  const c = g.curve;
  for (let i = 1; i < c.length; i++) {
    if (v <= c[i][0]) {
      const [[x0, y0], [x1, y1]] = [c[i - 1], c[i]];
      return x1 === x0 ? y1 : y0 + (y1 - y0) * (v - x0) / (x1 - x0);
    }
  }
  return c.at(-1)[1];
}
export function padReport(g, travel) {
  const a = Object.fromEntries(AXES.map(n => [n, 0]));
  let buttons = 0;
  for (const [p, input] of Object.entries(g.bind)) {
    const t = travel[p];
    if (!t) continue;
    if (BUTTONS[input]) { if (t.pressed) buttons |= BUTTONS[input]; } else a[input] = Math.max(a[input], response(g, t.mm));
  }
  const stick = s => {
    const pair = (plus, minus) => (g.snappy ? (plus === minus ? 0 : plus > minus ? plus : -minus) : plus - minus);
    let x = pair(a[s + '→'], a[s + '←']);
    let y = pair(a[s + '↑'], a[s + '↓']);
    const len = Math.hypot(x, y);
    // A real stick moves in a circle. The square option lets both axes reach full at once.
    if (!g.square && len > 1) { x /= len; y /= len; }
    return [x, y].map(v => Math.round(v * 32767));
  };
  const [lx, ly] = stick('LS');
  const [rx, ry] = stick('RS');
  return { buttons, lt: Math.round(a.LT * 255), rt: Math.round(a.RT * 255), lx, ly, rx, ry };
}
