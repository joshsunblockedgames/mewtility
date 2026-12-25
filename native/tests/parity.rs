//! The Rust driver against reference data from the JavaScript one (scripts/fixtures.mjs).
use mewtility::{effects::*, gamepad::*, keylogic::*, layout::*, protocol::*};
use serde_json::Value;

fn data() -> Value { serde_json::from_str(include_str!("fixtures.json")).unwrap() }
fn f(v: &Value) -> f64 { v.as_f64().unwrap() }
fn frame_of(v: &Value) -> Frame { std::array::from_fn(|i| std::array::from_fn(|c| f(&v[i][c]) as u8)) }

#[test]
fn every_effect_draws_the_same_picture() {
    let mut checked = 0;
    for case in data()["cases"].as_array().unwrap() {
        let mut e = Engine::new(Lighting::read(&case["lighting"]));
        e.fixed_hue = Some(0.25);
        let mut press = case["press"].as_array().unwrap().iter().peekable();
        for fr in case["frames"].as_array().unwrap() {
            let t = f(&fr["t"]);
            while let Some(p) = press.next_if(|p| f(&p[1]) <= t) { e.key(p[0].as_u64().unwrap() as u16, p[2].as_bool().unwrap(), f(&p[1])); }
            let travel = std::array::from_fn(|i| fr["travel"][KEYS[i].pos.to_string()].as_f64().unwrap_or(0.0));
            let got = e.frame(t, &travel);
            for i in 0..N { for c in 0..3 {
                let want = f(&fr["rgb"][i][c]);
                assert!((got[i][c] as f64 - want).abs() <= 1.0, "{} key {} at {t}: {:?} instead of {}", case["lighting"], KEYS[i].pos, got[i], fr["rgb"][i]);
                checked += 1;
            } }
        }
    }
    assert!(checked > 50_000);
}
#[test]
fn live_colours_pack_into_the_same_packets() {
    for case in data()["live"].as_array().unwrap() {
        let got = live_frames(&frame_of(&case["rgb"]));
        let want: Vec<Vec<u8>> = serde_json::from_value(case["packets"].clone()).unwrap();
        assert_eq!(got.iter().map(|p| p.to_vec()).collect::<Vec<_>>(), want);
        assert!(got.iter().map(|p| p[5] as usize).sum::<usize>() <= 255 && got.iter().all(|p| assert_safe(p).is_ok()));
    }
}
#[test]
fn advanced_keys_and_macros_have_the_same_bytes() {
    struct None0; impl Pipe for None0 { fn send(&mut self, _: &Packet) -> Res<()> { Ok(()) } fn recv(&mut self, _: std::time::Duration) -> Res<Option<Packet>> { Ok(None) } }
    let kb = Keyboard::new(Box::new(None0));
    let d = data();
    for case in d["adv"].as_array().unwrap() {
        let a = Advanced::read(&case["a"], &kb).unwrap();
        let want: Vec<u8> = serde_json::from_value(case["packet"].clone()).unwrap();
        assert_eq!(a.encode().to_vec(), want, "{}", case["a"]);
        assert_eq!(Advanced::decode(&a.encode()).unwrap(), a);
    }
    assert_eq!(macro_blob(&d["macros"]).unwrap(), serde_json::from_value::<Vec<u8>>(d["blob"].clone()).unwrap());
}
#[test]
fn keys_press_and_release_at_the_same_moments() {
    let d = data();
    for case in d["logic"].as_array().unwrap() {
        let s = &case["set"];
        let set = KeySet { actuation: f(&s["actuation"]), rapid: s["on"] == true, press: f(&s["press"]), release: f(&s["release"]), dead: s["dz"] == true, top: f(&s["top"]), bottom: f(&s["bottom"]) };
        let mut k = KeyState::default();
        for (i, mm) in d["track"].as_array().unwrap().iter().enumerate() { assert_eq!(k.update(f(mm), &set, 3.0), case["down"][i] == 1, "step {i} of {s}"); }
    }
    let mut p = DeeperWins::new([43, 45]);
    for (i, t) in d["pairTrack"].as_array().unwrap().iter().enumerate() {
        let (a, b) = (f(&t[0]), f(&t[1]));
        let got: Vec<(u16, u8)> = p.update((a, a > 1.0), (b, b > 1.0)).into_iter().map(|(k, d)| (k, d as u8)).collect();
        assert_eq!(serde_json::to_value(got).unwrap(), d["pair"][i], "step {i}");
    }
}
#[test]
fn the_gamepad_sends_the_same_reports() {
    for case in data()["pads"].as_array().unwrap() {
        let r = Pad::read(&case["g"]).report(|p| { let t = &case["travel"][p.to_string()]; Some((t["mm"].as_f64()?, t["pressed"] == true)) });
        let w = &case["report"];
        let got = [r.buttons as i64, r.lt as i64, r.rt as i64, r.lx as i64, r.ly as i64, r.rx as i64, r.ry as i64];
        assert_eq!(got, ["buttons", "lt", "rt", "lx", "ly", "rx", "ry"].map(|k| w[k].as_i64().unwrap()));
    }
}
#[test]
fn dangerous_packets_are_refused() {
    let raw = |cmd: u8, sub: u8, len: u8| { let mut p = [0u8; FRAME]; p[0] = cmd; p[1] = sub; p[3] = 1; p[5] = len; p[62] = checksum(&p); p };
    for (c, s, l) in [(0x11, 0, 0), (0x04, 0x02, 1), (0x14, 0, 0), (0x98, 1, 20), (0x98, 3, 0), (0xf0, 0, 0), (0x08, 3, 0)] { assert!(assert_safe(&raw(c, s, l)).is_err(), "{c:x} {s:x}"); }
    let mut p = raw(0x82, 1, 0); assert!(assert_safe(&p).is_ok()); p[7] = 1; assert!(assert_safe(&p).is_err());
}
