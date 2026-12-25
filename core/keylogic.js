// How a magnetic key decides it is pressed. Follows the published reading of the HERO firmware:
// the actuation point starts a stroke, then Rapid Trigger tracks the deepest and shallowest
// points until the key rises into its top dead zone, which ends the stroke.
export class KeyState {
  down = false;
  live = false; // a stroke is in progress
  turn = 0; // deepest point while down, shallowest while up
  update(mm, { actuation, rapid, deadzone }, travel = 3.4) {
    const top = deadzone?.on ? Math.min(deadzone.top, travel / 4) : 0;
    const bottom = deadzone?.on ? Math.min(deadzone.bottom, travel / 4) : 0;
    if (mm <= top) { this.down = this.live = false; this.turn = mm; return false; }
    if (!rapid?.on) { this.turn = mm; return (this.down = mm >= actuation); }
    if (!this.live) { this.turn = mm; return (this.down = this.live = mm >= actuation); }
    if (bottom && mm >= travel - bottom) { this.turn = mm; return (this.down = true); }
    if (this.down) {
      this.turn = Math.max(this.turn, mm);
      if (this.turn - mm >= rapid.release - 1e-9) { this.down = false; this.turn = mm; }
    } else {
      this.turn = Math.min(this.turn, mm);
      if (mm - this.turn >= rapid.press - 1e-9) { this.down = true; this.turn = mm; }
    }
    return this.down;
  }
}

/**
 * Continuous Rapid Trigger. The firmware always keeps Rapid Trigger running until the key
 * reaches its top dead zone, so "continuous" is what it does on its own. To make Rapid
 * Trigger end at the actuation point instead, the top dead zone is raised to that point.
 * The firmware caps a dead zone at a quarter of the switch's travel, so deeper actuation
 * points end at the cap.
 */
export const deadzoneCap = travel => Math.floor(travel / 4 * 100) / 100;
export function rapidDeadzone(own, actuation, rapid, continuous, travel = 3.4) {
  if (!rapid.on || continuous) return own;
  const top = Math.min(+(actuation - 0.01).toFixed(2), deadzoneCap(travel));
  return { top: Math.max(top, own.on ? own.top : 0.05), bottom: own.on ? own.bottom : 0.05, on: true };
}

/**
 * Rappy Snappy: of two held keys, the deeper one is active.
 * The two keys are stored on the keyboard as a "neutral" pair, so while both are held the
 * keyboard itself sends neither. This class then supplies the deeper one from the PC.
 * As soon as only one key is held the keyboard sends it again by itself, so both keys keep
 * working if the background program stops. Leaving the choice to the PC alone would not
 * work: Windows keeps auto-repeating the last key pressed, which would undo a release.
 */
export class DeeperWins {
  constructor(a, b, margin = 0.05) { Object.assign(this, { keys: [a, b], margin, sent: null, both: false }); }
  /** @returns {{key: number, down: boolean}[]} key events to send, in order */
  update(a, b) {
    const [x, y] = this.keys;
    let want = null;
    const entered = a.pressed && b.pressed && !this.both;
    this.both = a.pressed && b.pressed;
    if (this.both) {
      const lead = a.mm - b.mm;
      want = lead > this.margin ? x : lead < -this.margin ? y : this.sent ?? (lead >= 0 ? x : y);
    } else if ((a.pressed && this.sent === x) || (b.pressed && this.sent === y)) {
      want = this.sent; // the keyboard has taken this key over; releasing it here would drop it
    }
    // The keyboard has just let go of both keys, including one we count as already down.
    if (entered && want === this.sent) return [{ key: want, down: true }];
    return this.move(want);
  }
  move(want) {
    const out = [];
    if (this.sent !== null && this.sent !== want) out.push({ key: this.sent, down: false });
    if (want !== null && this.sent !== want) out.push({ key: want, down: true });
    this.sent = want;
    return out;
  }
  release() { this.both = false; return this.move(null); }
}
