//! Profiles and backups are plain files in the data folder.
use crate::protocol::Res;
use serde_json::Value;
use std::{fs, path::PathBuf};

pub struct Store { pub dir: PathBuf }
fn failed(e: std::io::Error) -> String { format!("Your data could not be saved: {e}") }
impl Store {
    pub fn new(dir: PathBuf) -> Store { let _ = fs::create_dir_all(dir.join("backups")); Store { dir } }
    fn file(&self) -> PathBuf { self.dir.join("state.json") }
    /// The saved state as text, or None. A damaged file is kept for a person to look at.
    pub fn read(&self) -> Option<(String, Value)> {
        let text = fs::read_to_string(self.file()).ok()?;
        match serde_json::from_str(&text) {
            Ok(v) => Some((text, v)),
            Err(_) => { let _ = fs::rename(self.file(), self.dir.join(format!("state.json.damaged-{}", crate::win::stamp()))); None }
        }
    }
    pub fn write(&self, state: &Value) -> Res<()> {
        let tmp = self.dir.join("state.json.tmp");
        fs::write(&tmp, state.to_string()).map_err(failed)?;
        fs::rename(tmp, self.file()).map_err(failed)
    }
    /// Newest first.
    pub fn backups(&self, id: &str) -> Vec<String> {
        let mut l: Vec<String> = fs::read_dir(self.dir.join("backups")).into_iter().flatten().flatten().filter_map(|e| e.file_name().into_string().ok()).filter(|n| n.ends_with(".json") && n.starts_with(id)).collect();
        l.sort_by(|a, b| b.cmp(a));
        l
    }
    pub fn add_backup(&self, b: &Value) -> Res<String> {
        let id = b["identity"]["id"].as_str().unwrap_or("");
        if b["format"] != "mewtility-backup" || b["slots"].as_array().is_none_or(|s| s.len() != 3) || id.len() != 12 || !id.bytes().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f')) { return Err("That is not a complete backup".into()); }
        let name = format!("{id}-{}.json", crate::win::stamp());
        fs::write(self.dir.join("backups").join(&name), b.to_string()).map_err(failed)?;
        Ok(name)
    }
    pub fn read_backup(&self, name: &str) -> Res<Value> {
        let plain = name.strip_suffix(".json").is_some_and(|n| !n.is_empty() && n.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_'));
        plain.then(|| fs::read_to_string(self.dir.join("backups").join(name)).ok()).flatten().and_then(|t| serde_json::from_str(&t).ok()).ok_or_else(|| "No such backup".into())
    }
}
