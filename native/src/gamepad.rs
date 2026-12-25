//! Turns key travel into an Xbox controller report. See core/gamepad.js.
use serde_json::Value;

#[derive(Clone, Copy, PartialEq, Default, Debug)]
pub struct Report { pub buttons: u16, pub lt: u8, pub rt: u8, pub lx: i16, pub ly: i16, pub rx: i16, pub ry: i16 }
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Input { Button(u16), Axis(usize) }
const BUTTONS: [(&str, u16); 15] = [("Up", 1), ("Down", 2), ("Left", 4), ("Right", 8), ("Start", 0x10), ("Back", 0x20), ("L3", 0x40), ("R3", 0x80),
    ("LB", 0x100), ("RB", 0x200), ("Guide", 0x400), ("A", 0x1000), ("B", 0x2000), ("X", 0x4000), ("Y", 0x8000)];
const AXES: [&str; 10] = ["LS↑", "LS↓", "LS←", "LS→", "RS↑", "RS↓", "RS←", "RS→", "LT", "RT"];

#[derive(Clone, Debug)]
pub struct Pad { pub bind: Vec<(u16, Input)>, curve: Vec<(f64, f64)>, start: f64, full: f64, square: bool, snappy: bool }
impl Pad {
    pub fn read(g: &Value) -> Pad {
        let input = |n: &str| BUTTONS.iter().find(|b| b.0 == n).map(|b| Input::Button(b.1)).or(AXES.iter().position(|a| *a == n).map(Input::Axis));
        let mut curve: Vec<_> = g["curve"].as_array().into_iter().flatten().filter_map(|p| Some((p[0].as_f64()?, p[1].as_f64()?))).collect();
        if curve.len() < 2 { curve = vec![(0.0, 0.0), (1.0, 1.0)]; }
        Pad {
            bind: g["bind"].as_object().into_iter().flatten().filter_map(|(p, n)| Some((p.parse().ok()?, input(n.as_str()?)?))).collect(),
            curve, start: g["start"].as_f64().unwrap_or(0.1), full: g["full"].as_f64().unwrap_or(2.7), square: g["square"] == true, snappy: g["snappy"] != false,
        }
    }
    /// Travel in mm to 0..1, through the range and the response curve.
    fn response(&self, mm: f64) -> f64 {
        let v = ((mm - self.start) / (self.full - self.start).max(0.1)).clamp(0.0, 1.0);
        for w in self.curve.windows(2) {
            let ((x0, y0), (x1, y1)) = (w[0], w[1]);
            if v <= x1 { return if x1 == x0 { y1 } else { y0 + (y1 - y0) * (v - x0) / (x1 - x0) }; }
        }
        self.curve[self.curve.len() - 1].1
    }
    /// `finger` gives depth in mm and whether the key counts as pressed.
    pub fn report(&self, finger: impl Fn(u16) -> Option<(f64, bool)>) -> Report {
        let mut a = [0.0f64; 10];
        let mut buttons = 0;
        for &(p, input) in &self.bind {
            let Some((mm, pressed)) = finger(p) else { continue };
            match input { Input::Button(b) => if pressed { buttons |= b }, Input::Axis(i) => a[i] = a[i].max(self.response(mm)) }
        }
        let pair = |plus: f64, minus: f64| if !self.snappy { plus - minus } else if plus == minus { 0.0 } else if plus > minus { plus } else { -minus };
        let stick = |s: usize| {
            let (mut x, mut y) = (pair(a[s + 3], a[s + 2]), pair(a[s], a[s + 1]));
            let len = x.hypot(y);
            // A real stick moves in a circle. The square option lets both axes reach full at once.
            if !self.square && len > 1.0 { x /= len; y /= len; }
            [x, y].map(|v| (v * 32767.0 + 0.5).floor() as i16)
        };
        let ([lx, ly], [rx, ry]) = (stick(0), stick(4));
        Report { buttons, lt: (a[8] * 255.0 + 0.5) as u8, rt: (a[9] * 255.0 + 0.5) as u8, lx, ly, rx, ry }
    }
}
