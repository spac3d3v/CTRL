//! Turns the phone view on and off and tells the window how to reach it.
use crate::util::{text, Result};
use crate::{lock, sample_metrics, AppState};
use ctrl_core::phone::{new_key, Server};
use serde::Serialize;
use std::net::{IpAddr, UdpSocket};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager};

pub const PORT: u16 = 47831;

#[derive(Default)]
pub struct Phone {
    server: Mutex<Option<Server>>,
    error: Mutex<Option<String>>,
    key_file: PathBuf,
}

impl Phone {
    pub fn new(key_file: PathBuf) -> Phone {
        Phone { key_file, ..Phone::default() }
    }

    fn key(&self) -> Result<String> {
        if let Ok(saved) = std::fs::read_to_string(&self.key_file) {
            let saved = saved.trim();
            if saved.len() == 32 && saved.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Ok(saved.to_string());
            }
        }
        self.replace_key()
    }

    fn replace_key(&self) -> Result<String> {
        let key = new_key()?;
        if let Some(dir) = self.key_file.parent() {
            std::fs::create_dir_all(dir).map_err(text("Cannot save the phone key"))?;
        }
        std::fs::write(&self.key_file, &key).map_err(text("Cannot save the phone key"))?;
        Ok(key)
    }
}

/// Starts or stops the server to match the setting.
pub fn apply(app: &AppHandle, on: bool) {
    let state = app.state::<AppState>();
    let mut server = lock(&state.phone.server);
    // Stop the old one first so that the port is free again.
    *server = None;
    let result = if on {
        let handle = app.clone();
        let stats = Arc::new(move || -> Result<String> {
            let metrics = sample_metrics(&handle.state::<AppState>())?;
            let mut json = serde_json::to_value(metrics).map_err(text("Cannot read this PC"))?;
            json["name"] = std::env::var("COMPUTERNAME").unwrap_or_default().into();
            Ok(json.to_string())
        });
        state.phone.key().and_then(|key| Server::start(PORT, key, stats)).map(|s| *server = Some(s))
    } else {
        Ok(())
    };
    *lock(&state.phone.error) = result.err();
}

/// Makes a new secret, so links shared earlier stop working.
pub fn reset(app: &AppHandle) -> Result<()> {
    let state = app.state::<AppState>();
    state.phone.replace_key()?;
    let on = lock(&state.config).phone_access;
    apply(app, on);
    Ok(())
}

/// The address of this PC on the local network. Connecting a UDP socket sends nothing.
fn address() -> Option<IpAddr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("192.168.255.255:9").or_else(|_| socket.connect("10.255.255.255:9")).ok()?;
    socket.local_addr().ok().map(|a| a.ip()).filter(|ip| !ip.is_loopback() && !ip.is_unspecified())
}

#[derive(Serialize)]
pub struct Link {
    url: Option<String>,
    /// The same address as a QR code, drawn in SVG.
    qr: Option<String>,
    error: Option<String>,
}

pub fn link(state: &AppState) -> Result<Link> {
    let mut link = Link { url: None, qr: None, error: lock(&state.phone.error).clone() };
    if lock(&state.phone.server).is_none() {
        return Ok(link);
    }
    let Some(ip) = address() else {
        link.error = Some("This PC is not connected to a network.".into());
        return Ok(link);
    };
    let url = format!("http://{ip}:{PORT}/{}/", state.phone.key()?);
    let code = qrcode::QrCode::new(&url).map_err(text("Cannot draw the code"))?;
    link.qr = Some(code.render::<qrcode::render::svg::Color>().min_dimensions(220, 220).build());
    link.url = Some(url);
    Ok(link)
}
