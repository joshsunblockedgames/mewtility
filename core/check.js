// Two questions about the real keyboard that the published notes leave open. Each test changes
// one or two keys, watches what the keyboard does, and always puts the old values back.
const wait = ms => new Promise(r => setTimeout(r, ms));

/**
 * Which Rapid Trigger distance is stored first? The key gets 0.20 mm for one and 1.00 mm for
 * the other. How far it rises before letting go shows which is which.
 */
export async function checkRapidOrder(kb, pos, { onStep, seconds = 30, interval = 2 } = {}) {
  const before = { rapid: await kb.getRapid([pos]), actuation: await kb.getActuation([pos]), dead: await kb.getDeadzones([pos]) };
  const order = kb.pressFirst;
  try {
    kb.pressFirst = true;
    await kb.setActuation({ [pos]: 0.5 });
    await kb.setDeadzones({ [pos]: { top: 0.1, bottom: 0.05, on: false } });
    await kb.setRapid({ [pos]: { on: true, press: 0.2, release: 1 } });
    let deepest = 0, was = false;
    const rises = [];
    for (const end = Date.now() + seconds * 1000; Date.now() < end && rises.length < 3;) {
      const { mm, pressed } = (await kb.travel([pos]))[pos];
      if (pressed) deepest = Math.max(deepest, mm);
      // Only a letting go from deep down counts; near the top the dead zone releases the key anyway.
      if (was && !pressed) { if (deepest >= 2) { rises.push(deepest - mm); } deepest = 0; }
      was = pressed;
      onStep?.({ mm, pressed, done: rises.length, of: 3 });
      await wait(interval);
    }
    if (rises.length < 3) return { ok: false, reason: 'The key was not pressed and released three times' };
    const rise = rises.sort((a, b) => a - b)[1];
    if (rise > 0.45 && rise < 0.75) return { ok: false, reason: `The key let go after ${rise.toFixed(2)} mm, which fits neither order` };
    return { ok: true, pressFirst: rise >= 0.75, rise };
  } finally {
    kb.pressFirst = order;
    await kb.setRapid(before.rapid);
    await kb.setActuation(before.actuation);
    await kb.setDeadzones(before.dead);
  }
}

/**
 * Two things about key pairs. Is the pressed flag still set for both keys when a neutral pair
 * cancels out? And does undocumented SOCD mode 2 compare depth? `active()` returns the position of the key the
 * PC currently receives. While both keys are held it has to follow whichever is deeper.
 */
export async function checkDeeperMode(kb, [a, b], active, { onStep, seconds = 40, interval = 2, settle = 40 } = {}) {
  const before = (await kb.getAdvanced()).filter(x => x.keys.some(k => k === a || k === b));
  try {
    for (const x of before) await kb.clearAdvanced(x);
    await kb.setAdvanced({ type: 'SOCD', keys: [a, b], mode: 2 });
    let flags = 0, held = 0;
    const tally = { [a]: [0, 0], [b]: [0, 0] };
    let leader = null, since = 0;
    for (const end = Date.now() + seconds * 1000; Date.now() < end && !(tally[a][1] >= 25 && tally[b][1] >= 25);) {
      const t = await kb.travel([a, b]);
      const gap = t[a].mm - t[b].mm;
      const both = t[a].mm > 1.8 && t[b].mm > 1.8;
      if (both) { held++; flags += t[a].pressed && t[b].pressed; }
      const now = both && Math.abs(gap) > 0.4 ? (gap > 0 ? a : b) : null;
      if (now !== leader) { leader = now; since = Date.now(); }
      // Give the key event a moment to reach the page before judging it.
      if (leader !== null && Date.now() - since >= settle) { tally[leader][1]++; if (active() === leader) tally[leader][0]++; }
      onStep?.({ a: t[a].mm, b: t[b].mm, left: tally[a][1], right: tally[b][1], of: 25 });
      await wait(interval);
    }
    const [x, y] = [tally[a], tally[b]];
    if (x[1] < 25 || y[1] < 25) return { ok: false, reason: 'Both keys need to be held together, with each one deeper for a moment' };
    return { ok: true, deeper: x[0] / x[1] > 0.95 && y[0] / y[1] > 0.95, rawBits: flags / held > 0.9 };
  } finally {
    await kb.clearAdvanced({ keys: [a, b] });
    for (const x of before) await kb.setAdvanced(x);
  }
}
