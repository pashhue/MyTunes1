use lofty::{prelude::*, tag::ItemKey};
use rusqlite::{params, Connection, OptionalExtension, Result};
use sha2::{Digest, Sha256};
use std::{borrow::Cow, fs, path::{Path, PathBuf}, time::UNIX_EPOCH};

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Track { id: String, title: String, artist: String, album: String, genre: String, year: Option<u32>, no: Option<u32>, duration: f64, added: i64, path: String, cover_path: Option<String> }

pub fn open(file: &Path) -> Result<Connection> {
    let db = Connection::open(file)?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS folders(path TEXT PRIMARY KEY);
        CREATE TABLE IF NOT EXISTS tracks(id TEXT PRIMARY KEY, path TEXT UNIQUE, sha TEXT, size INT, mtime INT, title TEXT, artist TEXT, album TEXT, year INT, num INT, duration REAL, added INT, cover TEXT, hidden INT DEFAULT 0, missing INT DEFAULT 0);
        CREATE INDEX IF NOT EXISTS tracks_sha ON tracks(sha);")?;
    // версия 2: жанр. ID треков сохраняются, mtime=0 заставляет перечитать теги при обновлении
    if !db.prepare("SELECT 1 FROM pragma_table_info('tracks') WHERE name='genre'")?.exists([])? {
        db.execute_batch("ALTER TABLE tracks ADD COLUMN genre TEXT; UPDATE tracks SET mtime=0; PRAGMA user_version = 2;")?;
    }
    Ok(db)
}

pub fn folders(db: &Connection) -> Result<Vec<PathBuf>> {
    db.prepare("SELECT path FROM folders")?.query_map([], |r| r.get::<_, String>(0).map(PathBuf::from))?.collect()
}

pub fn list(db: &Connection) -> Result<Vec<Track>> {
    db.prepare("SELECT id,title,artist,album,year,num,duration,added,path,cover,COALESCE(genre,'') FROM tracks WHERE hidden=0 AND missing=0")?
        .query_map([], |r| Ok(Track { id: r.get(0)?, title: r.get(1)?, artist: r.get(2)?, album: r.get(3)?, year: r.get(4)?, no: r.get(5)?, duration: r.get(6)?, added: r.get(7)?, path: r.get(8)?, cover_path: r.get(9)?, genre: r.get(10)? }))?
        .collect()
}

/// Копия каталога и пользовательских данных одним файлом; сами аудиофайлы не копируются.
pub fn backup(db: &Connection, file: &Path, user: &str) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let temp = file.with_extension("tmp");
    let _ = fs::remove_file(&temp);
    db.execute("VACUUM INTO ?1", [temp.to_string_lossy()])?;
    let copy = Connection::open(&temp)?;
    copy.execute_batch("CREATE TABLE backup(user TEXT)")?;
    copy.execute("INSERT INTO backup VALUES(?1)", [user])?;
    drop(copy);
    fs::rename(temp, file)?;
    Ok(())
}

/// Заменяет каталог данными из копии и возвращает пользовательские данные.
pub fn restore(db: &Connection, file: &Path) -> Result<String> {
    // чужой файл даёт ошибку здесь, до любых изменений
    let user: String = Connection::open_with_flags(file, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?.query_row("SELECT user FROM backup", [], |r| r.get(0))?;
    db.execute("ATTACH ?1 AS b", [file.to_string_lossy()])?;
    // копия может быть из прошлой версии: переносим только известные столбцы
    let columns: String = db.query_row("SELECT group_concat(name) FROM pragma_table_info('tracks','b') WHERE name IN (SELECT name FROM pragma_table_info('tracks','main'))", [], |r| r.get(0))?;
    let result = db.execute_batch(&format!("BEGIN; DELETE FROM folders; INSERT INTO folders SELECT * FROM b.folders; DELETE FROM tracks; INSERT INTO tracks({columns}) SELECT {columns} FROM b.tracks; UPDATE tracks SET mtime=0 WHERE genre IS NULL; COMMIT;"));
    if result.is_err() {
        let _ = db.execute_batch("ROLLBACK");
    }
    db.execute_batch("DETACH b")?;
    result.map(|_| user)
}

pub fn set_cover(db: &Connection, covers: &Path, ids: &[String], data: &[u8]) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let file = covers.join(hex(data));
    fs::create_dir_all(covers)?;
    fs::write(&file, data)?;
    for id in ids {
        db.execute("UPDATE tracks SET cover=?2 WHERE id=?1", params![id, file.to_string_lossy()])?;
    }
    Ok(())
}

fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        if e.file_type().is_ok_and(|t| t.is_dir()) {
            walk(&p, out);
        } else if p.extension().and_then(|x| x.to_str()).is_some_and(|x| ["mp3", "flac", "aac", "m4a", "ogg", "opus", "wav"].contains(&x.to_ascii_lowercase().as_str())) {
            out.push(p);
        }
    }
}

fn hex(data: &[u8]) -> String {
    Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
}

fn import(db: &Connection, path: &Path, covers: &Path) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let meta = fs::metadata(path)?;
    let (size, mtime) = (meta.len() as i64, meta.modified()?.duration_since(UNIX_EPOCH)?.as_secs() as i64);
    let p = path.to_string_lossy().into_owned();
    let known: Option<(String, i64, i64)> = db.query_row("SELECT id,size,mtime FROM tracks WHERE path=?1", [&p], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional()?;
    if known.as_ref().is_some_and(|k| (k.1, k.2) == (size, mtime)) {
        return Ok(());
    }
    let sha = hex(&fs::read(path)?);
    let mut id = known.map(|k| k.0);
    if id.is_none() {
        let same: Option<(String, String)> = db.query_row("SELECT id,path FROM tracks WHERE sha=?1", [&sha], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
        if let Some((old_id, old_path)) = same {
            if Path::new(&old_path).exists() {
                return Ok(()); // дубликат
            }
            id = Some(old_id); // файл переместили
        }
    }
    let file = lofty::read_from_path(path)?;
    let tag = file.primary_tag().or_else(|| file.first_tag());
    let text = |v: Option<Cow<str>>| v.map(Cow::into_owned).filter(|s| !s.is_empty());
    let title = tag.and_then(|t| text(t.title())).unwrap_or_else(|| path.file_stem().unwrap_or_default().to_string_lossy().into_owned());
    let artist = tag.and_then(|t| text(t.artist())).unwrap_or_else(|| "Неизвестный исполнитель".into());
    let album = tag.and_then(|t| text(t.album())).unwrap_or_else(|| "Без альбома".into());
    let genre = tag.and_then(|t| text(t.genre())).unwrap_or_default();
    let year: Option<u32> = tag.and_then(|t| t.get_string(ItemKey::Year).or_else(|| t.get_string(ItemKey::RecordingDate))).and_then(|s| s.get(..4)?.parse().ok());
    let num = tag.and_then(|t| t.track());
    let cover = match tag.and_then(|t| t.pictures().first()) {
        Some(pic) => {
            let f = covers.join(hex(pic.data()));
            if !f.exists() {
                fs::write(&f, pic.data())?;
            }
            Some(f.to_string_lossy().into_owned())
        }
        None => None,
    };
    let id = id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    db.execute("INSERT INTO tracks(id,path,sha,size,mtime,title,artist,album,year,num,duration,added,cover,genre) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,unixepoch()*1000,?12,?13)
        ON CONFLICT(id) DO UPDATE SET path=?2,sha=?3,size=?4,mtime=?5,title=?6,artist=?7,album=?8,year=?9,num=?10,duration=?11,cover=COALESCE(?12,cover),genre=?13,missing=0",
        params![id, p, sha, size, mtime, title, artist, album, year, num, file.properties().duration().as_secs_f64(), cover, genre])?;
    Ok(())
}

/// Возвращает число файлов, которые не удалось прочитать. Оригиналы не изменяются.
pub fn scan(db: &Connection, root: &Path, covers: &Path) -> Result<u32> {
    if !root.is_dir() {
        return Ok(0); // диск отключён: каталог не трогаем
    }
    let mut files = Vec::new();
    walk(root, &mut files);
    let _ = fs::create_dir_all(covers);
    let tx = db.unchecked_transaction()?;
    let failed = files.iter().filter(|f| import(&tx, f, covers).is_err()).count() as u32;
    let all: Vec<String> = tx.prepare("SELECT path FROM tracks")?.query_map([], |r| r.get(0))?.collect::<Result<_>>()?;
    for p in all.iter().filter(|p| Path::new(p).starts_with(root)) {
        tx.execute("UPDATE tracks SET missing=?2 WHERE path=?1", params![p, !Path::new(p).exists()])?;
    }
    tx.commit()?;
    Ok(failed)
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn wav(p: &Path, n: u32) {
        let mut v = Vec::new();
        v.extend(b"RIFF");
        v.extend((36 + n).to_le_bytes());
        v.extend(b"WAVEfmt ");
        for x in [16u32, 0x0001_0001, 8000, 8000, 0x0008_0001] {
            v.extend(x.to_le_bytes());
        }
        v.extend(b"data");
        v.extend(n.to_le_bytes());
        v.resize(44 + n as usize, 128);
        fs::write(p, v).unwrap();
    }

    #[test]
    fn scan_keeps_ids() {
        let root = std::env::temp_dir().join(format!("mytunes-{}", uuid::Uuid::new_v4()));
        let (music, covers) = (root.join("music"), root.join("covers"));
        fs::create_dir_all(music.join("sub")).unwrap();
        wav(&music.join("a.wav"), 800);
        wav(&music.join("sub").join("b.wav"), 900);
        fs::copy(music.join("a.wav"), music.join("sub").join("copy.wav")).unwrap();
        let db = open(&root.join("db")).unwrap();
        let run = || {
            assert_eq!(scan(&db, &music, &covers).unwrap(), 0);
            let mut l = list(&db).unwrap();
            l.sort_by(|a, b| a.duration.total_cmp(&b.duration));
            l.into_iter().map(|t| t.id).collect::<Vec<_>>()
        };
        let first = run();
        assert_eq!(first.len(), 2, "дубликат пропущен");
        fs::remove_file(music.join("sub").join("copy.wav")).unwrap();
        fs::rename(music.join("a.wav"), music.join("moved.wav")).unwrap();
        assert_eq!(run(), first, "перемещение сохраняет ID");
        wav(&music.join("sub").join("b.wav"), 950);
        assert_eq!(run(), first, "изменение сохраняет ID");
        fs::remove_file(music.join("sub").join("b.wav")).unwrap();
        assert_eq!(run().len(), 1, "удалённый файл скрыт");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn backup_restores_catalog() {
        let dir = std::env::temp_dir().join(format!("mytunes-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        wav(&dir.join("a.wav"), 800);
        let db = open(Path::new(":memory:")).unwrap();
        scan(&db, &dir, &dir.join("covers")).unwrap();
        let id = list(&db).unwrap()[0].id.clone();
        set_cover(&db, &dir.join("covers"), &[id], b"img").unwrap();
        assert!(list(&db).unwrap()[0].cover_path.is_some(), "обложка назначена");
        let file = dir.join("x.mytunes");
        backup(&db, &file, "{}").unwrap();
        db.execute("DELETE FROM tracks", []).unwrap();
        assert_eq!(restore(&db, &file).unwrap(), "{}");
        assert!(restore(&db, &dir.join("a.wav")).is_err(), "чужой файл отклонён");
        assert_eq!(list(&db).unwrap().len(), 1);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn old_library_keeps_ids_after_update() {
        let dir = std::env::temp_dir().join(format!("mytunes-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        wav(&dir.join("a.wav"), 800);
        let file = dir.join("db");
        let old = Connection::open(&file).unwrap();
        old.execute_batch("CREATE TABLE folders(path TEXT PRIMARY KEY); CREATE TABLE tracks(id TEXT PRIMARY KEY, path TEXT UNIQUE, sha TEXT, size INT, mtime INT, title TEXT, artist TEXT, album TEXT, year INT, num INT, duration REAL, added INT, cover TEXT, hidden INT DEFAULT 0, missing INT DEFAULT 0);").unwrap();
        old.execute("INSERT INTO tracks(id,path,sha,size,mtime,title,artist,album,duration,added) VALUES('old',?1,'x',844,1,'t','a','b',1.0,1)", [dir.join("a.wav").to_string_lossy()]).unwrap();
        drop(old);
        let db = open(&file).unwrap();
        assert_eq!(list(&db).unwrap()[0].id, "old", "каталог читается до обновления");
        assert_eq!(scan(&db, &dir, &dir.join("covers")).unwrap(), 0);
        let tracks = list(&db).unwrap();
        assert_eq!((tracks.len(), tracks[0].id.as_str()), (1, "old"));
        drop(db);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn real_tags() {
        let Ok(dir) = std::env::var("MYTUNES_SAMPLES") else { return };
        let db = open(Path::new(":memory:")).unwrap();
        assert_eq!(scan(&db, Path::new(&dir), &std::env::temp_dir().join("mytunes-covers")).unwrap(), 0);
        for t in list(&db).unwrap() {
            println!("{} | {} | {} | {:?} | cover={}", t.title, t.artist, t.album, t.no, t.cover_path.is_some());
        }
    }
}
