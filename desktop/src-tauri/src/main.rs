#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod catalog;
mod sync;

use std::{net::UdpSocket, path::PathBuf, sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex}};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::DialogExt;

fn err(e: impl ToString) -> String {
    e.to_string()
}

fn open(app: &AppHandle) -> Result<(rusqlite::Connection, PathBuf), String> {
    let dir = app.path().app_data_dir().map_err(err)?;
    let covers = dir.join("covers");
    std::fs::create_dir_all(&covers).map_err(err)?;
    let db = catalog::open(&dir.join("library.db")).map_err(err)?;
    // веб-часть может читать только обложки и выбранные пользователем папки
    for folder in catalog::folders(&db).map_err(err)?.iter().chain([&covers]) {
        app.asset_protocol_scope().allow_directory(folder, true).map_err(err)?;
    }
    Ok((db, covers))
}

#[tauri::command]
async fn library(app: AppHandle) -> Result<Vec<catalog::Track>, String> {
    catalog::list(&open(&app)?.0).map_err(err)
}

#[tauri::command]
async fn rescan(app: AppHandle) -> Result<u32, String> {
    let (db, covers) = open(&app)?;
    let mut failed = 0;
    for folder in catalog::folders(&db).map_err(err)? {
        failed += catalog::scan(&db, &folder, &covers).map_err(err)?;
    }
    Ok(failed)
}

#[tauri::command]
async fn add_folder(app: AppHandle) -> Result<u32, String> {
    let Some(picked) = app.dialog().file().blocking_pick_folder() else { return Ok(0) };
    let folder = picked.into_path().map_err(err)?;
    open(&app)?.0.execute("INSERT OR IGNORE INTO folders VALUES(?1)", [folder.to_string_lossy()]).map_err(err)?;
    rescan(app).await
}

#[tauri::command]
async fn hide(app: AppHandle, id: String) -> Result<(), String> {
    open(&app)?.0.execute("UPDATE tracks SET hidden=1 WHERE id=?1", [id]).map_err(err)?;
    Ok(())
}

#[derive(Default)]
struct Share(Mutex<Option<Arc<AtomicBool>>>);

#[tauri::command]
fn sync_stop(share: tauri::State<Share>) {
    if let Some(stop) = share.0.lock().unwrap().take() {
        stop.store(true, Ordering::Relaxed);
    }
}

#[tauri::command]
async fn sync_start(app: AppHandle, user: serde_json::Value) -> Result<String, String> {
    sync_stop(app.state::<Share>());
    let (body, files) = sync::manifest(&open(&app)?.0, &user).map_err(err)?;
    // UDP connect ничего не отправляет, а только выбирает сетевой интерфейс
    let socket = UdpSocket::bind("0.0.0.0:0").map_err(err)?;
    socket.connect("192.0.2.1:9").map_err(err)?;
    let ip = socket.local_addr().map_err(err)?.ip();
    let code = uuid::Uuid::new_v4().simple().to_string()[..8].to_string();
    let stop = Arc::new(AtomicBool::new(false));
    let port = sync::start("0.0.0.0:0", body, files, code.clone(), stop.clone())?;
    *app.state::<Share>().0.lock().unwrap() = Some(stop);
    Ok(format!("{ip}:{port}/{code}"))
}

#[tauri::command]
async fn backup(app: AppHandle, user: String) -> Result<(), String> {
    let Some(file) = app.dialog().file().add_filter("MyTunes", &["mytunes"]).set_file_name("library.mytunes").blocking_save_file() else { return Ok(()) };
    catalog::backup(&open(&app)?.0, &file.into_path().map_err(err)?, &user).map_err(err)
}

#[tauri::command]
async fn restore(app: AppHandle) -> Result<Option<String>, String> {
    let Some(file) = app.dialog().file().add_filter("MyTunes", &["mytunes"]).blocking_pick_file() else { return Ok(None) };
    catalog::restore(&open(&app)?.0, &file.into_path().map_err(err)?).map(Some).map_err(err)
}

#[tauri::command]
async fn set_cover(app: AppHandle, ids: Vec<String>, data: Vec<u8>) -> Result<(), String> {
    let (db, covers) = open(&app)?;
    catalog::set_cover(&db, &covers, &ids, &data).map_err(err)
}

// Без консоли сбой при запуске не виден, поэтому пишем журнал и показываем окно с ошибкой.
fn report(text: &str) {
    use std::io::Write;
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(std::env::temp_dir().join("mytunes-log.txt")) {
        let _ = writeln!(file, "{text}");
    }
}

fn alert(text: &str) {
    report(text);
    #[cfg(windows)]
    {
        #[link(name = "user32")]
        extern "system" {
            fn MessageBoxW(window: *mut std::ffi::c_void, text: *const u16, caption: *const u16, kind: u32) -> i32;
        }
        let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
        unsafe { MessageBoxW(std::ptr::null_mut(), wide(text).as_ptr(), wide("MyTunes").as_ptr(), 0x10) };
    }
}

// Пишет в журнал, в каком модуле и по какому смещению произошёл аварийный сбой.
#[cfg(windows)]
mod crash {
    use std::{ffi::c_void, ptr::null_mut};
    #[repr(C)]
    struct Record { code: u32, flags: u32, next: *mut c_void, address: *const c_void }
    #[repr(C)]
    pub struct Pointers { record: *const Record, context: *mut c_void }
    #[link(name = "kernel32")]
    extern "system" {
        fn SetUnhandledExceptionFilter(filter: unsafe extern "system" fn(*const Pointers) -> i32) -> *mut c_void;
        fn GetModuleHandleExW(flags: u32, address: *const c_void, module: *mut *mut c_void) -> i32;
        fn GetModuleFileNameW(module: *mut c_void, name: *mut u16, size: u32) -> u32;
    }
    unsafe extern "system" fn filter(info: *const Pointers) -> i32 {
        let record = &*(*info).record;
        let (mut module, mut name, mut len) = (null_mut(), [0u16; 260], 0);
        if GetModuleHandleExW(6, record.address, &mut module) != 0 {
            len = GetModuleFileNameW(module, name.as_mut_ptr(), 260);
        }
        super::report(&format!("сбой {:08X} в {} + {:#x}", record.code, String::from_utf16_lossy(&name[..len as usize]), record.address as usize - module as usize));
        0 // дальше обрабатывает Windows
    }
    pub fn install() {
        unsafe { SetUnhandledExceptionFilter(filter) };
    }
}

fn main() {
    report("старт");
    #[cfg(windows)]
    crash::install();
    std::panic::set_hook(Box::new(|panic| alert(&format!("Ошибка: {panic}"))));
    match tauri::webview_version() {
        Ok(version) => report(&format!("запуск {}, WebView2 {version}", env!("CARGO_PKG_VERSION"))),
        Err(e) => return alert(&format!("Не найден Microsoft Edge WebView2 Runtime: {e}")),
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Share::default())
        .setup(|_| {
            report("окно создано");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![library, rescan, add_folder, hide, sync_start, sync_stop, backup, restore, set_cover])
        .run(tauri::generate_context!())
        .expect("error while running MyTunes");
}
