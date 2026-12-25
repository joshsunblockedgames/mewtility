//! The updater against a small web server on this computer.
use mewtility::update::*;
use std::io::{Read, Write};
use std::net::TcpListener;

/// Answers /latest with a release, and /file with its setup program.
fn server(edit: impl Fn(String) -> String + Send + 'static, file: &'static [u8]) -> Source {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", l.local_addr().unwrap());
    let release = edit(format!(r##"{{"tag_name":"v2.0.0","body":"- Something new","assets":[{{"name":"other.txt"}},{{"name":"mewtility-setup.exe","size":{},"digest":"sha256:{}","browser_download_url":"{url}/file"}}]}}"##, file.len(), sha256(file)));
    std::thread::spawn(move || for s in l.incoming() {
        let mut s = s.unwrap();
        let mut b = [0; 2048];
        let n = s.read(&mut b).unwrap();
        let path = String::from_utf8_lossy(&b[..n]).split(' ').nth(1).unwrap_or("").to_string();
        let (code, body) = match path.as_str() { "/latest" => ("200 OK", release.as_bytes()), "/file" => ("200 OK", file), _ => ("404 Not Found", &b""[..]) };
        let _ = write!(s, "HTTP/1.1 {code}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
        let _ = s.write_all(body);
    });
    Source::local(&url).unwrap()
}
const FILE: &[u8] = &[7; 300_000];

#[test]
fn versions_compare_as_numbers() {
    assert!(newer("0.10.0", "0.9.9") && newer("v1.0.0", "0.99.0"));
    for (a, b) in [("0.4.0", "0.4.0"), ("0.3.9", "0.4.0"), ("nightly", "0.4.0"), ("1.0", "0.4.0"), ("1.0.0.0", "0.4.0"), ("1.0.0-beta", "0.4.0"), ("", "0.4.0")] { assert!(!newer(a, b), "{a} {b}"); }
}
#[test]
fn the_hash_is_sha256() { assert_eq!(sha256(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"); }
#[test]
fn a_newer_release_is_found_and_downloaded_whole() {
    let s = server(|r| r, FILE);
    let r = latest(&s, "1.9.9").unwrap().unwrap();
    assert_eq!((r.version.as_str(), r.notes.as_str(), r.size), ("2.0.0", "- Something new", FILE.len()));
    let mut seen = 0;
    assert_eq!(download(&r, &mut |n| seen = n).unwrap(), FILE);
    assert_eq!(seen, FILE.len());
    assert_eq!(latest(&s, "2.0.0").unwrap(), None);
    assert_eq!(latest(&s, "2.0.1").unwrap(), None);
}
#[test]
fn a_file_that_differs_from_its_published_hash_is_refused() {
    let r = latest(&server(|r| r.replace(&sha256(FILE), &"0".repeat(64)), FILE), "1.0.0").unwrap().unwrap();
    assert!(download(&r, &mut |_| {}).unwrap_err().contains("does not match"));
}
#[test]
fn a_release_without_a_checkable_file_from_the_right_place_is_refused() {
    for (from, to) in [("sha256:", "md5:"), ("mewtility-setup.exe", "setup.exe"), ("http://127.0.0.1", "http://127.0.0.2"), ("\"tag_name\":\"v2.0.0\"", "\"tag_name\":7")] {
        let e = latest(&server(move |r| r.replace(from, to), FILE), "1.0.0");
        assert!(e.is_err(), "{from} {e:?}");
    }
    assert!(latest(&Source::local("http://127.0.0.1:9").unwrap(), "1.0.0").unwrap_err().contains("internet"));
}
#[test]
fn only_this_computer_can_stand_in_for_github() {
    for u in ["https://example.com", "http://example.com", "http://127.0.0.1.example.com:80", "http://localhost:80"] { assert!(Source::local(u).is_none(), "{u}"); }
}
