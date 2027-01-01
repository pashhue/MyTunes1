//! Временный LAN-канал, протокол 1. Только чтение; трафик не шифруется.
use rusqlite::Connection;
use serde_json::{json, Value};
use std::{collections::HashMap, fs::File, path::PathBuf, sync::{atomic::{AtomicBool, Ordering}, Arc}, thread, time::{Duration, Instant, SystemTime, UNIX_EPOCH}};
use tiny_http::{Header, Response, Server};

pub fn manifest(db: &Connection, user: &Value) -> rusqlite::Result<(String, HashMap<String, PathBuf>)> {
    let mut files = HashMap::new();
    let tracks = db.prepare("SELECT id,path,sha,size FROM tracks WHERE hidden=0 AND missing=0")?
        .query_map([], |r| {
            let id: String = r.get(0)?;
            let path = PathBuf::from(r.get::<_, String>(1)?);
            let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
            files.insert(id.clone(), path);
            Ok(json!({ "id": id, "file": name, "sha256": r.get::<_, String>(2)?, "size": r.get::<_, i64>(3)? }))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let created = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
    let body = json!({ "protocol": 1, "package": uuid::Uuid::new_v4().to_string(), "sender": "desktop", "created": created, "tracks": tracks, "favs": user["favs"], "playlists": user["lists"] });
    Ok((body.to_string(), files))
}

/// Возвращает порт. Канал закрывается по stop, после 10 минут простоя или 20 неверных кодов.
pub fn start(address: &str, manifest: String, files: HashMap<String, PathBuf>, code: String, stop: Arc<AtomicBool>) -> Result<u16, String> {
    let server = Server::http(address).map_err(|e| e.to_string())?;
    let port = server.server_addr().to_ip().ok_or("нет порта")?.port();
    thread::spawn(move || {
        let (mut last, mut wrong) = (Instant::now(), 0);
        while !stop.load(Ordering::Relaxed) && wrong < 20 && last.elapsed() < Duration::from_secs(600) {
            let Ok(Some(request)) = server.recv_timeout(Duration::from_millis(300)) else { continue };
            // веб-клиенту нужен CORS; доступ всё равно только по коду
            let cors = Header::from_bytes("Access-Control-Allow-Origin", "*").expect("постоянный заголовок");
            let url = request.url().to_string();
            let parts: Vec<&str> = url.trim_start_matches('/').split('/').collect();
            let _ = match parts.as_slice() {
                [c, "manifest"] if *c == code => request.respond(Response::from_string(manifest.clone()).with_header(cors)),
                [c, "file", id] if *c == code => match files.get(*id).and_then(|p| File::open(p).ok()) {
                    Some(file) => request.respond(Response::from_file(file).with_header(cors)),
                    None => request.respond(Response::empty(404).with_header(cors)),
                },
                _ => {
                    wrong += 1;
                    request.respond(Response::empty(403).with_header(cors))
                }
            };
            last = Instant::now();
        }
    });
    Ok(port)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{io::{Read, Write}, net::TcpStream};

    /// Ручной сервер для проверки веб-клиента: cargo test serve_for_browser -- --ignored
    #[test]
    #[ignore]
    fn serve_for_browser() {
        let samples = std::env::var("MYTUNES_SAMPLES").unwrap();
        let db = crate::catalog::open(std::path::Path::new(":memory:")).unwrap();
        crate::catalog::scan(&db, std::path::Path::new(&samples), &std::env::temp_dir().join("mytunes-covers")).unwrap();
        let ids: Vec<String> = manifest(&db, &json!({})).unwrap().1.into_keys().collect();
        let (body, files) = manifest(&db, &json!({ "favs": [ids[0]], "lists": [{ "id": "p1", "name": "С компьютера", "ids": ids }] })).unwrap();
        start("127.0.0.1:47999", body, files, "test".into(), Arc::new(AtomicBool::new(false))).unwrap();
        thread::sleep(Duration::from_secs(40));
    }

    #[test]
    fn transfers_real_file_only_with_code() {
        let dir = std::env::temp_dir().join(format!("mytunes-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        crate::catalog::tests::wav(&dir.join("a.wav"), 5000);
        let db = crate::catalog::open(std::path::Path::new(":memory:")).unwrap();
        crate::catalog::scan(&db, &dir, &dir.join("covers")).unwrap();
        let (body, files) = manifest(&db, &json!({ "favs": [], "lists": [] })).unwrap();
        let id = files.keys().next().unwrap().clone();
        let stop = Arc::new(AtomicBool::new(false));
        let port = start("127.0.0.1:0", body, files, "secret".into(), stop.clone()).unwrap();
        let get = |path: String| {
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            write!(s, "GET {path} HTTP/1.0\r\n\r\n").unwrap();
            let mut out = Vec::new();
            s.read_to_end(&mut out).unwrap();
            out
        };
        assert!(get("/wrong/manifest".into()).starts_with(b"HTTP/1.0 403"));
        assert!(String::from_utf8_lossy(&get("/secret/manifest".into())).contains("\"sha256\""));
        assert!(get(format!("/secret/file/{id}")).ends_with(&std::fs::read(dir.join("a.wav")).unwrap()));
        stop.store(true, Ordering::Relaxed);
        thread::sleep(Duration::from_secs(2));
        assert!(TcpStream::connect(("127.0.0.1", port)).is_err(), "канал закрыт");
        std::fs::remove_dir_all(dir).unwrap();
    }
}
