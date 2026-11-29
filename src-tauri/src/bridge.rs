//! Optional "phone bridge": a tiny web server on the shop's own Wi-Fi so a phone on the same
//! network can (1) show a recharge code to dial and (2) hand an SMS text to this computer.
//!
//! It never moves money and never dials: the phone page only fills the dialler, and a person
//! presses call. Off unless the owner switches it on. Nothing here talks to the internet.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream, UdpSocket};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::State;

use crate::error::{AppError, AppResult};

const PAGE: &str = include_str!("../bridge/page.html");
/// A request larger than this is dropped (an SMS is a few hundred bytes).
const MAX_BODY: usize = 64 * 1024;
/// At most this many items wait on either side, so a stuck phone cannot fill the memory.
const MAX_QUEUE: usize = 200;
/// At most this many requests are handled at once; a device that opens thousands of
/// connections cannot make this small shop PC start thousands of threads.
const MAX_CONNECTIONS: usize = 16;

#[derive(Default)]
struct Shared {
    token: Mutex<String>,
    /// Things the phone should offer to dial; removed when the phone says "done".
    pending: Mutex<Vec<Value>>,
    /// SMS texts received from the phone, waiting for the app to collect them.
    sms: Mutex<Vec<Value>>,
    last_seen: Mutex<Option<Instant>>,
    /// Requests being handled right now.
    busy: AtomicUsize,
}

#[derive(Default)]
pub struct BridgeState {
    shared: Arc<Shared>,
    /// The port in use and the stop switch of ITS listener. Each listener has its own switch,
    /// so stopping an old one can never silence the one that replaces it.
    running: Mutex<Option<(u16, Arc<AtomicBool>)>>,
}

#[derive(Serialize)]
pub struct BridgeInfo {
    port: u16,
    /// This computer's addresses on the local network.
    ips: Vec<String>,
}

#[derive(Serialize)]
pub struct BridgeStatus {
    running: bool,
    port: Option<u16>,
    /// Seconds since the phone page last asked for something; None if it never did.
    last_seen_secs: Option<u64>,
    pending: usize,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Local network addresses, found by asking the OS which interface it would use for a LAN
/// address. No packet is sent.
fn local_ips() -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for target in ["10.255.255.255:1", "192.168.255.255:1", "172.31.255.255:1"] {
        if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
            if sock.connect(target).is_ok() {
                if let Ok(addr) = sock.local_addr() {
                    let ip = addr.ip();
                    if !ip.is_loopback() && !ip.is_unspecified() {
                        let s = ip.to_string();
                        if !out.contains(&s) {
                            out.push(s);
                        }
                    }
                }
            }
        }
    }
    out
}

fn respond(stream: &mut TcpStream, status: &str, content_type: &str, body: &[u8]) {
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\n\
         Cache-Control: no-store\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body);
}

fn json_ok(stream: &mut TcpStream, value: &Value) {
    respond(stream, "200 OK", "application/json; charset=utf-8", value.to_string().as_bytes());
}

/// Reads one small HTTP request: (method, path, body).
fn read_request(stream: &mut TcpStream) -> Option<(String, String, Vec<u8>)> {
    stream.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    let mut buf: Vec<u8> = Vec::new();
    let mut chunk = [0u8; 2048];
    let head_end = loop {
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos + 4;
        }
        if buf.len() > 16 * 1024 {
            return None;
        }
    };
    let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
    let mut lines = head.lines();
    let mut first = lines.next()?.split_whitespace();
    let method = first.next()?.to_string();
    let path = first.next()?.split('?').next()?.to_string();
    let length = lines
        .filter_map(|l| l.split_once(':'))
        .find(|(k, _)| k.eq_ignore_ascii_case("content-length"))
        .and_then(|(_, v)| v.trim().parse::<usize>().ok())
        .unwrap_or(0);
    if length > MAX_BODY {
        return None;
    }
    let mut body = buf[head_end..].to_vec();
    while body.len() < length {
        let n = stream.read(&mut chunk).ok()?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..n]);
    }
    body.truncate(length);
    Some((method, path, body))
}

fn handle(mut stream: TcpStream, shared: &Shared) {
    let Some((method, path, body)) = read_request(&mut stream) else {
        return;
    };
    // Every address starts with /b/<pairing code>; anything else is refused.
    let token = lock(&shared.token).clone();
    let prefix = format!("/b/{token}");
    let Some(rest) = path.strip_prefix(&prefix).filter(|_| !token.is_empty()) else {
        respond(&mut stream, "403 Forbidden", "text/plain", b"forbidden");
        return;
    };
    *lock(&shared.last_seen) = Some(Instant::now());
    match (method.as_str(), rest.trim_end_matches('/')) {
        ("GET", "") => respond(&mut stream, "200 OK", "text/html; charset=utf-8", PAGE.as_bytes()),
        // Lets the helper app check that it scanned the right code and reached this app.
        ("GET", "/api/hello") => json_ok(
            &mut stream,
            &json!({ "ok": true, "app": "barakah-store", "version": env!("CARGO_PKG_VERSION") }),
        ),
        ("GET", "/api/pending") => {
            let items = lock(&shared.pending).clone();
            json_ok(&mut stream, &json!({ "items": items }));
        }
        ("POST", "/api/done") => {
            let id = serde_json::from_slice::<Value>(&body)
                .ok()
                .and_then(|v| v.get("id").and_then(|i| i.as_str().map(str::to_string)));
            if let Some(id) = id {
                lock(&shared.pending).retain(|p| p.get("id").and_then(|i| i.as_str()) != Some(&id));
            }
            json_ok(&mut stream, &json!({ "ok": true }));
        }
        ("POST", "/api/sms") => match serde_json::from_slice::<Value>(&body) {
            Ok(v) if v.get("body").and_then(|b| b.as_str()).is_some_and(|b| !b.trim().is_empty()) => {
                // Only the two text fields are kept, whatever else was sent.
                let text = |key: &str| v.get(key).and_then(|x| x.as_str()).unwrap_or("").to_string();
                // "at": when the phone received it (milliseconds since 1970). The helper app
                // sends it so a message that waited on the phone keeps its real time.
                let at = v.get("at").and_then(|x| x.as_i64()).filter(|n| *n > 0);
                let clean = json!({ "sender": text("sender"), "body": text("body"), "at": at });
                let mut queue = lock(&shared.sms);
                if queue.len() < MAX_QUEUE {
                    queue.push(clean);
                    drop(queue);
                    json_ok(&mut stream, &json!({ "ok": true }));
                } else {
                    // Say so, instead of telling the phone "sent" and dropping the message.
                    drop(queue);
                    respond(&mut stream, "503 Service Unavailable", "text/plain", b"queue full");
                }
            }
            _ => respond(&mut stream, "400 Bad Request", "text/plain", b"bad request"),
        },
        _ => respond(&mut stream, "404 Not Found", "text/plain", b"not found"),
    }
}

/// Starts (or restarts) the server. Returns the port and this computer's LAN addresses.
#[tauri::command]
pub fn bridge_start(state: State<'_, BridgeState>, port: u16, token: String) -> AppResult<BridgeInfo> {
    if token.len() < 8 || !token.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err(AppError::new("bridge", "bad pairing code"));
    }
    // Bind the new port BEFORE touching the old listener: if the port is taken, the bridge
    // that was working keeps working and the state stays truthful.
    let mut running = lock(&state.running);
    if running.as_ref().map(|r| r.0) != Some(port) {
        let listener = TcpListener::bind(("0.0.0.0", port))
            .map_err(|e| AppError::new("bridge_port", e.to_string()))?;
        listener
            .set_nonblocking(true)
            .map_err(|e| AppError::new("bridge", e.to_string()))?;
        if let Some((_, old_stop)) = running.take() {
            old_stop.store(true, Ordering::SeqCst);
        }
        let stop = Arc::new(AtomicBool::new(false));
        let stop_flag = Arc::clone(&stop);
        let shared = Arc::clone(&state.shared);
        std::thread::spawn(move || loop {
            if stop_flag.load(Ordering::SeqCst) {
                break;
            }
            match listener.accept() {
                Ok((stream, _)) => {
                    if shared.busy.load(Ordering::SeqCst) >= MAX_CONNECTIONS {
                        // Too many at once: drop this one (the phone page simply asks again).
                        continue;
                    }
                    let _ = stream.set_nonblocking(false);
                    shared.busy.fetch_add(1, Ordering::SeqCst);
                    let shared = Arc::clone(&shared);
                    std::thread::spawn(move || {
                        handle(stream, &shared);
                        shared.busy.fetch_sub(1, Ordering::SeqCst);
                    });
                }
                Err(_) => std::thread::sleep(Duration::from_millis(60)),
            }
        });
        *running = Some((port, stop));
    }
    *lock(&state.shared.token) = token;
    Ok(BridgeInfo { port, ips: local_ips() })
}

#[tauri::command]
pub fn bridge_stop(state: State<'_, BridgeState>) {
    if let Some((_, stop)) = lock(&state.running).take() {
        stop.store(true, Ordering::SeqCst);
    }
    lock(&state.shared.pending).clear();
    *lock(&state.shared.last_seen) = None;
}

/// Offers something to dial on the phone page. `item` is { id, title, sub, dial }.
#[tauri::command]
pub fn bridge_push(state: State<'_, BridgeState>, item: Value) -> AppResult<()> {
    if lock(&state.running).is_none() {
        return Err(AppError::new("bridge_off", "the phone bridge is not running"));
    }
    let mut pending = lock(&state.shared.pending);
    if pending.len() >= MAX_QUEUE {
        pending.remove(0);
    }
    pending.push(item);
    Ok(())
}

/// Hands over the SMS texts received since the last call.
#[tauri::command]
pub fn bridge_take_sms(state: State<'_, BridgeState>) -> Vec<Value> {
    std::mem::take(&mut *lock(&state.shared.sms))
}

#[tauri::command]
pub fn bridge_status(state: State<'_, BridgeState>) -> BridgeStatus {
    let port = lock(&state.running).as_ref().map(|r| r.0);
    BridgeStatus {
        running: port.is_some(),
        port,
        last_seen_secs: lock(&state.shared.last_seen).map(|t| t.elapsed().as_secs()),
        pending: lock(&state.shared.pending).len(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(port: u16, raw: &str) -> String {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.write_all(raw.as_bytes()).unwrap();
        let mut out = String::new();
        let _ = s.read_to_string(&mut out);
        out
    }

    #[test]
    fn serves_only_the_paired_phone() {
        let shared = Arc::new(Shared::default());
        *lock(&shared.token) = "abc12345".to_string();
        lock(&shared.pending).push(json!({ "id": "1", "title": "01711111111", "dial": "*1#" }));
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = Arc::clone(&shared);
        std::thread::spawn(move || {
            for stream in listener.incoming().take(8).flatten() {
                handle(stream, &server);
            }
        });

        // A wrong pairing code gets nothing.
        assert!(request(port, "GET /b/wrong/api/pending HTTP/1.1\r\n\r\n").starts_with("HTTP/1.1 403"));
        // The right one sees what is waiting and the page.
        let pending = request(port, "GET /b/abc12345/api/pending HTTP/1.1\r\n\r\n");
        assert!(pending.starts_with("HTTP/1.1 200") && pending.contains("01711111111"));
        assert!(request(port, "GET /b/abc12345/ HTTP/1.1\r\n\r\n").contains("<!doctype html>"));
        // An SMS is queued for the app; "done" clears the dial request.
        let hello = request(port, "GET /b/abc12345/api/hello HTTP/1.1\r\n\r\n");
        assert!(hello.starts_with("HTTP/1.1 200") && hello.contains("barakah-store"));
        let body = r#"{"sender":"bKash","body":"Cash In Tk 500","at":1795000000000,"x":1}"#;
        let sms = format!(
            "POST /b/abc12345/api/sms HTTP/1.1\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        );
        assert!(request(port, &sms).starts_with("HTTP/1.1 200"));
        assert_eq!(lock(&shared.sms).len(), 1);
        // Only the known fields are kept; the time the phone received it comes along.
        assert_eq!(
            lock(&shared.sms)[0],
            json!({ "sender": "bKash", "body": "Cash In Tk 500", "at": 1795000000000i64 })
        );
        let done = "POST /b/abc12345/api/done HTTP/1.1\r\nContent-Length: 10\r\n\r\n{\"id\":\"1\"}";
        assert!(request(port, done).starts_with("HTTP/1.1 200"));
        assert!(lock(&shared.pending).is_empty());
    }
}
