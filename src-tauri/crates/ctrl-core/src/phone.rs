//! A tiny read-only web server so a phone on the same network can watch this PC.
//! It answers two addresses, both behind a secret key, and changes nothing.
use std::io::{Read, Write};
use std::net::{IpAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

const PAGE: &str = include_str!("phone.html");
const MAX_REQUEST: usize = 4096;
const MAX_CONNECTIONS: usize = 8;

pub type Stats = dyn Fn() -> Result<String, String> + Send + Sync;

#[derive(Debug, PartialEq)]
enum Route {
    Page,
    Stats,
    Missing,
}

fn same(a: &[u8], b: &[u8]) -> bool {
    // Takes as long for a near miss as for a wild guess.
    a.len() == b.len() && a.iter().zip(b).fold(0, |d, (x, y)| d | (x ^ y)) == 0
}

fn route(request: &str, key: &str) -> Route {
    let mut words = request.lines().next().unwrap_or_default().split(' ');
    let (Some("GET"), Some(path)) = (words.next(), words.next()) else { return Route::Missing };
    let Some((given, rest)) = path.strip_prefix('/').and_then(|p| p.split_once('/')) else { return Route::Missing };
    if key.len() < 16 || !same(given.as_bytes(), key.as_bytes()) {
        return Route::Missing;
    }
    match rest {
        "" => Route::Page,
        "stats" => Route::Stats,
        _ => Route::Missing,
    }
}

/// Only devices on a home or office network, never the wider internet.
fn local(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_private() || v4.is_loopback() || v4.is_link_local(),
        IpAddr::V6(v6) => v6.is_loopback() || v6.to_ipv4_mapped().is_some_and(|v4| local(IpAddr::V4(v4))),
    }
}

/// A new 128-bit secret, as hexadecimal.
pub fn new_key() -> Result<String, String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|e| format!("Cannot create a key: {e}"))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn respond(mut stream: TcpStream, key: &str, stats: &Stats) {
    // Windows hands accepted sockets the listener's non-blocking mode.
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));
    let started = Instant::now();
    let mut request = Vec::new();
    let mut chunk = [0u8; 512];
    while !request.windows(4).any(|w| w == b"\r\n\r\n") {
        match stream.read(&mut chunk) {
            Ok(n) if n > 0 && request.len() + n <= MAX_REQUEST && started.elapsed() < Duration::from_secs(5) => {
                request.extend_from_slice(&chunk[..n])
            }
            _ => return,
        }
    }
    let (status, kind, body) = match route(&String::from_utf8_lossy(&request), key) {
        Route::Page => ("200 OK", "text/html; charset=utf-8", PAGE.to_string()),
        Route::Stats => match stats() {
            Ok(json) => ("200 OK", "application/json", json),
            Err(_) => ("500 Internal Server Error", "text/plain", "Cannot read this PC".into()),
        },
        Route::Missing => ("404 Not Found", "text/plain", "Not found".into()),
    };
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\
         Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\n\
         Content-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes()).and_then(|()| stream.write_all(body.as_bytes()));
}

/// Serves until dropped.
pub struct Server {
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
    pub port: u16,
}

impl Server {
    pub fn start(port: u16, key: String, stats: Arc<Stats>) -> Result<Server, String> {
        let listener = TcpListener::bind(("0.0.0.0", port))
            .map_err(|e| format!("Cannot open port {port}. Another program may be using it: {e}"))?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let stop = Arc::new(AtomicBool::new(false));
        let stopping = stop.clone();
        let busy = Arc::new(AtomicUsize::new(0));
        let thread = thread::spawn(move || {
            while !stopping.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok((stream, from)) if local(from.ip()) && busy.load(Ordering::SeqCst) < MAX_CONNECTIONS => {
                        busy.fetch_add(1, Ordering::SeqCst);
                        let (key, stats, busy) = (key.clone(), stats.clone(), busy.clone());
                        thread::spawn(move || {
                            respond(stream, &key, stats.as_ref());
                            busy.fetch_sub(1, Ordering::SeqCst);
                        });
                    }
                    Ok(_) => {}
                    Err(_) => thread::sleep(Duration::from_millis(100)),
                }
            }
        });
        Ok(Server { stop, thread: Some(thread), port })
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY: &str = "0123456789abcdef0123456789abcdef";

    fn get(port: u16, path: &str) -> String {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(s, "GET {path} HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
        let mut out = String::new();
        s.read_to_string(&mut out).unwrap();
        out
    }

    #[test]
    fn answers_only_with_the_key() {
        let server = Server::start(0, KEY.into(), Arc::new(|| Ok("{\"cpu\":5}".to_string()))).unwrap();
        assert!(get(server.port, &format!("/{KEY}/")).contains("<title>CTRL</title>"));
        assert!(get(server.port, &format!("/{KEY}/stats")).ends_with("{\"cpu\":5}"));
        for bad in ["/", "/stats", "/wrong/stats", &format!("/{KEY}"), &format!("/{KEY}/../stats")] {
            assert!(get(server.port, bad).starts_with("HTTP/1.1 404"), "{bad}");
        }
        assert_eq!(route(&format!("POST /{KEY}/stats HTTP/1.1"), KEY), Route::Missing);
        assert_eq!(route("GET //stats HTTP/1.1", ""), Route::Missing);
        let port = server.port;
        drop(server);
        assert!(TcpStream::connect(("127.0.0.1", port)).is_err());
    }

    #[test]
    fn keys_and_addresses() {
        assert_eq!(new_key().unwrap().len(), 32);
        assert_ne!(new_key().unwrap(), new_key().unwrap());
        assert!(local("192.168.1.20".parse().unwrap()));
        assert!(!local("8.8.8.8".parse().unwrap()));
    }
}
