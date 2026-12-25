//! How a magnetic key decides it is pressed, and which of two keys is deeper. See core/keylogic.js.
#[derive(Clone, Copy, PartialEq, Debug, Default)]
pub struct KeySet { pub actuation: f64, pub rapid: bool, pub press: f64, pub release: f64, pub dead: bool, pub top: f64, pub bottom: f64 }

#[derive(Clone, Copy, Default)]
pub struct KeyState { pub down: bool, live: bool, turn: f64 }
impl KeyState {
    pub fn update(&mut self, mm: f64, s: &KeySet, travel: f64) -> bool {
        let cap = |v: f64| if s.dead { v.min(travel / 4.0) } else { 0.0 };
        let (top, bottom) = (cap(s.top), cap(s.bottom));
        if mm <= top { *self = KeyState { turn: mm, ..Default::default() }; return false; }
        if !s.rapid { self.turn = mm; self.down = mm >= s.actuation; return self.down; }
        if !self.live { self.turn = mm; self.live = mm >= s.actuation; self.down = self.live; return self.down; }
        if bottom > 0.0 && mm >= travel - bottom { self.turn = mm; self.down = true; return true; }
        if self.down {
            self.turn = self.turn.max(mm);
            if self.turn - mm >= s.release - 1e-9 { self.down = false; self.turn = mm; }
        } else {
            self.turn = self.turn.min(mm);
            if mm - self.turn >= s.press - 1e-9 { self.down = true; self.turn = mm; }
        }
        self.down
    }
}

/// Turning "continuous" off raises the top dead zone to the actuation point, which ends Rapid Trigger
/// there. The firmware caps a dead zone at a quarter of the switch's travel.
pub fn rapid_deadzone(s: &mut KeySet, continuous: bool, travel: f64) {
    if !s.rapid || continuous { return; }
    let cap = (travel / 4.0 * 100.0).floor() / 100.0;
    let top = (((s.actuation - 0.01) * 100.0).round() / 100.0).min(cap);
    s.top = top.max(if s.dead { s.top } else { 0.05 });
    if !s.dead { s.bottom = 0.05; }
    s.dead = true;
}

/// Rappy Snappy. The pair is stored as "neutral", so while both keys are held the keyboard sends
/// neither and this supplies the deeper one. Alone, a key is always the keyboard's own business.
pub struct DeeperWins { pub keys: [u16; 2], pub sent: Option<u16>, pub both: bool }
pub type Finger = (f64, bool);
impl DeeperWins {
    pub fn new(keys: [u16; 2]) -> Self { DeeperWins { keys, sent: None, both: false } }
    /// Key events to send, in order.
    pub fn update(&mut self, a: Finger, b: Finger) -> Vec<(u16, bool)> {
        let [x, y] = self.keys;
        let entered = a.1 && b.1 && !self.both;
        self.both = a.1 && b.1;
        let want = if self.both {
            let lead = a.0 - b.0;
            if lead > 0.05 { Some(x) } else if lead < -0.05 { Some(y) } else { self.sent.or(Some(if lead >= 0.0 { x } else { y })) }
        } else if a.1 && self.sent == Some(x) || b.1 && self.sent == Some(y) { self.sent } else { None };
        // The keyboard has just let go of both keys, including one we count as already down.
        if entered && want == self.sent { return want.map(|k| (k, true)).into_iter().collect(); }
        self.switch(want)
    }
    fn switch(&mut self, want: Option<u16>) -> Vec<(u16, bool)> {
        if self.sent == want { return Vec::new(); }
        let old = std::mem::replace(&mut self.sent, want);
        old.map(|k| (k, false)).into_iter().chain(want.map(|k| (k, true))).collect()
    }
    pub fn release(&mut self) -> Vec<(u16, bool)> { self.both = false; self.switch(None) }
}
