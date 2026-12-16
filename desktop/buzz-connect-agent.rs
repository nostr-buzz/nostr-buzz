//! Private stdio-only adapter to the pinned Noscat SDK. No CLI, shell,
//! clipboard, terminal or service commands are exposed by this executable.
use noscat_client::{AccessGroup, AccessRule, Client, ClientConfig, Event, IdentitySource};
use serde_json::{json, Value};
use std::{collections::{BTreeMap, HashMap}, io::{self, BufRead, Write}, path::{Path, PathBuf}, sync::{Arc, Mutex}, time::Duration};

const MAX_FILE: u64 = 4 * 1024 * 1024 * 1024;
type Rows = Arc<Mutex<BTreeMap<u64, Value>>>;

fn clean(s: &str) -> String {
    s.chars().filter(|c| !c.is_control() && !matches!(*c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')).take(512).collect()
}

fn filename(path: &Path) -> String {
    clean(&path.file_name().unwrap_or_default().to_string_lossy())
}

fn npub(s: &str) -> bool {
    s.len() == 63 && s.starts_with("npub1") &&
        s[5..].bytes().all(|b| b"qpzry9x8gf2tvdw0s3jn54khce6mua7l".contains(&b))
}

fn apply_event(rows: &mut BTreeMap<u64, Value>, event: Event) {
    match event {
        Event::TransferStarted { id, peer, name, size, incoming, .. } => {
            rows.insert(id, json!({"id": id.to_string(), "peer": peer, "name": clean(&name), "size": size, "bytes": 0, "incoming": incoming, "state": "transferring"}));
        }
        Event::TransferProgress { id, sent, total, .. } => {
            if let Some(row) = rows.get_mut(&id) { row["bytes"] = json!(sent); row["size"] = json!(total); }
        }
        Event::TransferDone { id, path, .. } => {
            if let Some(row) = rows.get_mut(&id) {
                row["state"] = json!("complete");
                row["bytes"] = row["size"].clone();
                row["name"] = json!(filename(&path));
            }
        }
        Event::TransferPartial { id, .. } => {
            if let Some(row) = rows.get_mut(&id) { row["state"] = json!("partial"); }
        }
        Event::TransferFailed { id, peer, error, path } => {
            let row = rows.entry(id).or_insert_with(|| json!({"id":id.to_string(),"peer":peer,"name":path.as_deref().map(filename).unwrap_or_default(),"incoming":path.is_none(),"size":0,"bytes":0}));
            row["state"] = json!("failed"); row["error"] = json!(clean(&error));
        }
        Event::TransferCancelled { id, .. } => {
            if let Some(row) = rows.get_mut(&id) { row["state"] = json!("cancelled"); }
        }
        // Never handle chat, clipboard, terminal or service events.
        _ => {}
    }
    while rows.len() > 100 {
        let oldest = rows.iter().find(|(_, r)| !matches!(r["state"].as_str(), Some("transferring" | "queued"))).map(|(id, _)| *id);
        match oldest { Some(id) => { rows.remove(&id); }, None => break }
    }
}

fn deny(client: &Client, peer: Option<&str>) -> Result<(), String> {
    for group in [AccessGroup::Send, AccessGroup::Services, AccessGroup::Control] {
        client.set_access(peer, group, Some(AccessRule::Deny)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

struct Agent {
    client: Client,
    inbox: PathBuf,
    rows: Rows,
    sends: HashMap<u64, (String, PathBuf)>,
    receiving: Vec<String>,
    listening: bool,
}

impl Agent {
    fn new(dir: PathBuf, reachable: bool) -> Result<Self, String> {
        let inbox = dir.join("received");
        std::fs::create_dir_all(&inbox).map_err(|e| e.to_string())?;
        let mut client = Client::start(ClientConfig {
            identity: IdentitySource::File(dir.join("identity.nsec")),
            mesh_dir: Some(dir),
            reachable: if reachable { Some(None) } else { None },
            max_incoming_bytes: Some(MAX_FILE),
            proxy_port: Some(0),
            ..ClientConfig::default()
        }).map_err(|e| e.to_string())?;
        deny(&client, None)?;
        for member in client.members() {
            if !member.this_device { deny(&client, Some(&member.npub))?; }
        }
        let events = client.events().ok_or("Missing SDK event stream")?;
        let rows = Rows::default();
        let event_rows = rows.clone();
        std::thread::spawn(move || {
            while let Ok(event) = events.recv() {
                if let Ok(mut rows) = event_rows.lock() { apply_event(&mut rows, event); }
            }
        });
        let mut agent = Self { client, inbox, rows, sends: HashMap::new(), receiving: Vec::new(), listening: false };
        agent.listen()?;
        Ok(agent)
    }

    fn listen(&mut self) -> Result<(), String> {
        if self.client.in_mesh() && !self.listening {
            self.client.up(self.inbox.clone(), None).map_err(|e| e.to_string())?;
            self.listening = true;
        }
        Ok(())
    }

    fn member(&self, peer: &str) -> bool {
        npub(peer) && self.client.members().iter().any(|m| !m.this_device && m.npub == peer)
    }

    fn snapshot(&mut self) -> Result<Value, String> {
        let members: Vec<_> = self.client.members().into_iter().map(|m| json!({
            "peer": m.npub, "name": m.name.map(|n| clean(&n)), "self": m.this_device,
            "online": m.online, "connected": m.connected,
            "receiving": self.receiving.contains(&m.npub), "state": format!("{:?}", m.state)
        })).collect();
        self.receiving.retain(|peer| members.iter().any(|m| m["peer"].as_str() == Some(peer.as_str())));
        let rows = self.rows.lock().map_err(|_| "Transfer state unavailable")?;
        self.sends.retain(|id, _| rows.get(id).is_some_and(|r| matches!(r["state"].as_str(), Some("queued" | "transferring"))));
        let transfers: Vec<_> = rows.values().rev().cloned().collect();
        let requests: Vec<_> = self.client.join_requests().into_iter().map(|r| json!({"peer":r.npub,"name":r.name.map(|n| clean(&n))})).collect();
        Ok(json!({"running":true,"mesh":self.client.mesh_name(),"identity":self.client.npub(),"pairing":self.client.pairing_uri(),"members":members,"requests":requests,"transfers":transfers}))
    }

    fn execute(&mut self, req: &Value) -> Result<Value, String> {
        let action = req["action"].as_str().unwrap_or("");
        let peer = req["value"].as_str().unwrap_or("");
        let mut message = None;
        match action {
            "status" => {},
            "create" if !self.client.in_mesh() => {
                self.client.create_mesh("Buzz Connect").map_err(|e| e.to_string())?;
                self.listen()?;
            }
            "join" if !self.client.in_mesh() && npub(peer.strip_prefix("noscat:").unwrap_or(peer)) => {
                self.client.join(peer, Duration::from_secs(60)).map_err(|e| e.to_string())?;
                self.listen()?;
            }
            "invite" if self.client.in_mesh() && npub(peer) && peer != self.client.npub() => {
                let invited = self.client.invite(peer).map_err(|e| e.to_string())?;
                message = Some(if invited.welcome_accepted { "Invitation sent." } else { "Device added; invitation delivery pending." });
            }
            "remove" if self.member(peer) => {
                deny(&self.client, Some(peer))?;
                self.receiving.retain(|p| p != peer);
                self.client.remove(peer).map_err(|e| e.to_string())?;
            }
            "allow" if self.listening && self.member(peer) => {
                self.client.set_access(Some(peer), AccessGroup::Send, Some(AccessRule::Allow)).map_err(|e| e.to_string())?;
                if !self.receiving.iter().any(|p| p == peer) { self.receiving.push(peer.into()); }
            }
            "deny" if self.member(peer) => {
                deny(&self.client, Some(peer))?;
                self.receiving.retain(|p| p != peer);
            }
            "send" if self.listening && self.member(peer) => {
                let path: PathBuf = serde_json::from_value(req["path"].clone()).map_err(|_| "Invalid file path")?;
                if !path.is_absolute() { return Err("File path must be absolute".into()); }
                let metadata = std::fs::metadata(&path).map_err(|e| e.to_string())?;
                if !metadata.is_file() || metadata.len() > MAX_FILE { return Err("Choose a regular file up to 4 GiB.".into()); }
                if self.sends.len() >= 8 { return Err("Wait for an existing transfer to finish.".into()); }
                if self.sends.values().any(|(p, f)| p == peer && f == &path) { return Err("This file is already being sent to this device.".into()); }
                let mut rows = self.rows.lock().map_err(|_| "Transfer state unavailable")?;
                let id = self.client.send_file(path.clone(), peer);
                rows.insert(id, json!({"id":id.to_string(),"peer":peer,"name":filename(&path),"size":metadata.len(),"bytes":0,"incoming":false,"state":"queued"}));
                self.sends.insert(id, (peer.into(), path));
            }
            "cancel" => {
                let id: u64 = peer.parse().map_err(|_| "Invalid transfer ID")?;
                let (target, path) = self.sends.get(&id).ok_or("Transfer is no longer active")?;
                if !self.client.cancel_transfer(target, path) { return Err("Transfer already ended".into()); }
                message = Some("Cancellation requested.");
            }
            _ => return Err("Action unavailable or device key invalid.".into()),
        }
        let mut result = self.snapshot()?;
        if let Some(message) = message { result["output"] = json!(message); }
        Ok(result)
    }
}

fn reply(value: Value) {
    let mut out = io::stdout().lock();
    let _ = writeln!(out, "{}", value);
    let _ = out.flush();
}

fn main() {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() == Some(std::ffi::OsStr::new("--version")) {
        println!("buzz-connect-agent 0.10.0");
        return;
    }
    // Parent supplies the directory; no network-accessible control port.
    let Some(dir) = std::env::args_os().nth(1).map(PathBuf::from) else { return; };
    let reachable = args.next().as_deref() == Some(std::ffi::OsStr::new("--reachable"));
    let mut agent = match Agent::new(dir, reachable) {
        Ok(agent) => agent,
        Err(error) => { reply(json!({"error":error})); return; }
    };
    reply(json!({"ok":true}));
    for line in io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        let result = serde_json::from_str::<Value>(&line).map_err(|_| "Invalid request".into()).and_then(|req| agent.execute(&req));
        reply(match result { Ok(value) => json!({"result":value}), Err(error) => json!({"error":error}) });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn transfer_only_finishes_on_verified_done() {
        let mut rows = BTreeMap::new();
        apply_event(&mut rows, Event::TransferStarted {id:1, peer:"peer".into(), name:"sample".into(), size:10, incoming:true, path:None});
        apply_event(&mut rows, Event::TransferProgress {id:1, peer:"peer".into(), path:"sample.noscat-part".into(), sent:10, total:10});
        assert_eq!(rows[&1]["state"], "transferring");
        apply_event(&mut rows, Event::TransferDone {id:1, peer:"peer".into(), path:"sample (1)".into()});
        assert_eq!(rows[&1]["state"], "complete");
        assert_eq!(rows[&1]["name"], "sample (1)");
    }
    #[test]
    fn clipboard_event_is_ignored() {
        let mut rows = BTreeMap::new();
        apply_event(&mut rows, Event::Clipboard {peer:"peer".into(), text:"not our clipboard".into()});
        assert!(rows.is_empty());
    }
}
