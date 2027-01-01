import { useEffect, useMemo, useRef, useState } from "react";
import { parseBlob } from "music-metadata";
import brand from "../brand.json";
import { db, type Track, type User } from "./db";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { LogicalSize } from "@tauri-apps/api/dpi";
import { AddTracks, NewList, Playlists, repeatIcon, repeatOneIcon, shuffleIcon, CoverPicker, Full, Header, Home, Panel } from "./extra";
import logo from "./logo.svg";
import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";

const desktop = isTauri();
const read = () => (desktop ? invoke<Track[]>("library") : db<Track[]>("tracks", (s) => s.getAll()));
const load = async () => (await read()).map((t) => ({ ...t, genre: t.genre || "Без жанра" }));

const c = brand.colors;
const themes: Record<string, string[]> = {
  Signature: [c.background, "#34270F", c.text, "#B5A78C", c.accent],
  "Индиго": ["#0B0D17", "#15192B", "#F1F5F9", "#8E9AB0", "#6366F1"],
  "Минимализм": ["#121212", "#1E1E1E", "#EAEAEA", "#9E9E9E", "#1DB954"],
  "Ночной винил": ["#161412", "#231F1C", "#F5EFE6", "#A39A90", "#E5A93C"],
  "Клубный": ["#0F1115", "#1A1D24", "#F3F4F6", "#9CA3AF", "#00E5FF"],
};
const css = `body{margin:0;font:14px Inter,system-ui,sans-serif}.app{display:grid;grid-template:1fr auto/var(--nav) 1fr auto;height:100vh;background:var(--bg);color:var(--t)}
nav,footer{background:var(--card)}nav,main{overflow:auto;padding:12px}nav{overflow-x:hidden}nav button{display:block;width:100%;text-align:left}
button,input,select{font:inherit;color:inherit;background:var(--card);border:0;border-radius:6px;padding:6px 10px;margin:2px}button{cursor:pointer;background:none}button:hover,.on{color:var(--a)}
input:not([type]){border:1px solid var(--t2)}table{width:100%;border-collapse:collapse}td{padding:4px 6px;border-bottom:1px solid var(--card)}td img{width:32px;height:32px;border-radius:4px}small{color:var(--t2)}
footer{grid-column:1/-1;display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 12px;min-height:64px}footer img{width:56px;height:56px;border-radius:6px}input[type=range]{accent-color:var(--a)}
td:nth-child(3){width:100%}td{white-space:nowrap}td:nth-child(3){white-space:normal}td select{width:56px}input[type=file]{width:100%;padding:0;margin:0;font-size:12px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:12px}.card{text-align:left;padding:8px;background:var(--card);transition:transform .3s}.card:hover{transform:translateY(-3px)}button:active{transform:scale(.98)}.art{display:block;width:100%;height:auto;flex-shrink:0;aspect-ratio:1;object-fit:cover;border-radius:8px}td img,footer img{object-fit:cover}
.card{padding:0;overflow:hidden}.card .art{border-radius:0}.cap{display:block;padding:6px 8px}.tile{padding:0;margin:0;width:100%;text-align:left}svg{vertical-align:middle}.modal{position:fixed;inset:0;z-index:6;display:grid;place-content:center;background:#000a}.modal>div{background:var(--card);padding:16px;border-radius:10px}
.full{position:fixed;inset:0;z-index:5;overflow:auto;display:flex;flex-direction:column;align-items:center;gap:8px;padding:16px;color:#f3ebdd;animation:up .3s}.full>.art{width:min(42vh,85vw)}.full input[type=range]{min-width:min(500px,85vw)}@keyframes up{from{transform:translateY(40px);opacity:0}}
.still *{transition:none!important;animation:none!important}.compact td{padding:0 6px}.compact td img{width:22px;height:22px}@media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
@media(max-width:700px){.app{grid-template:auto 1fr auto/1fr}footer{grid-column:1}nav{max-height:30vh}aside{display:none}}
aside{width:240px;overflow:auto;padding:12px;background:var(--card)}aside button{display:block}.head{display:flex;gap:16px;align-items:flex-end;margin:8px 0}.nonav nav{visibility:hidden;padding:0;width:0}.app.mini{grid-template:1fr/1fr}.mini nav,.mini main,.mini aside{display:none}.mini footer{align-content:center}`;

const time = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const store = (k: string, d: string) => localStorage.getItem("mt." + k) ?? d;

export function App() {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [user, setUser] = useState<User>({ favs: [], lists: [] });
  const [view, setView] = useState("home");
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"added" | "title" | "artist" | "album" | "year" | "duration" | "no">("added");
  const [theme, setTheme] = useState(store("theme", "Signature"));
  const [queue, setQueue] = useState<string[]>([]);
  const [current, setCurrent] = useState(store("track", ""));
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<"нет" | "все" | "один">("нет");
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [status, setStatus] = useState("");
  const [limit, setLimit] = useState(200);
  const [full, setFull] = useState(false);
  const [history, setHistory] = useState<string[]>(() => JSON.parse(store("history", "[]")));
  const [still, setStill] = useState(store("still", "") === "1");
  const [compact, setCompact] = useState(store("compact", "") === "1");
  const [custom, setCustom] = useState(store("accent", ""));
  const [size, setSize] = useState(store("size", "14"));
  const [navWidth, setNavWidth] = useState(store("nav", "220"));
  const [panel, setPanel] = useState(store("panel", "1"));
  const [noNav, setNoNav] = useState(false);
  const [mini, setMini] = useState(false);
  const pref = (key: string, value: string, set: (v: string) => void) => { set(value); localStorage.setItem("mt." + key, value); };
  const go = (v: string, f: string) => { setView(v); setFilter(f); };
  const [creating, setCreating] = useState<string | null>(null); // "" — пустой, иначе ID трека
  const audio = useRef<HTMLAudioElement>(null);
  const autoplay = useRef(false);

  const byId = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);
  const track = byId.get(current);
  const covers = useMemo(() => new Map(tracks.filter((t) => t.cover || t.coverPath).map((t) => [t.id, t.coverPath ? convertFileSrc(t.coverPath) : URL.createObjectURL(t.cover!)])), [tracks]);
  useEffect(() => () => covers.forEach((u) => URL.revokeObjectURL(u)), [covers]);
  const order = useMemo(() => {
    if (!shuffle) return queue;
    const a = [...queue];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  }, [queue, shuffle]);

  useEffect(() => {
    (async () => {
      setTracks(await load());
      const u = await db<User | undefined>("user", (s) => s.get("me"));
      if (u) setUser(u);
      setQueue(JSON.parse(store("queue", "[]")));
    })().catch((e) => setStatus("Ошибка базы: " + e));
  }, []);
  useEffect(() => { localStorage.setItem("mt.theme", theme); }, [theme]);
  useEffect(() => { if (queue.length) localStorage.setItem("mt.queue", JSON.stringify(queue)); }, [queue]);

  useEffect(() => {
    let url = "", stale = false;
    const restore = current === store("track", "") ? Number(store("pos", "0")) : 0;
    localStorage.setItem("mt.track", current);
    const source = !track ? Promise.resolve("") : desktop ? Promise.resolve(convertFileSrc(track.path!)) : db<Blob | undefined>("files", (s) => s.get(current)).then((b) => (b ? URL.createObjectURL(b) : ""));
    source.then((src) => {
      const a = audio.current;
      if (stale) return URL.revokeObjectURL(src);
      if (!a || !src) return;
      a.src = url = src;
      a.currentTime = restore;
      if (autoplay.current) a.play().catch(() => setStatus("Не удалось воспроизвести файл"));
    });
    return () => { stale = true; if (url) URL.revokeObjectURL(url); };
  }, [track?.id]);

  const save = (u: User) => { setUser(u); db("user", (s) => s.put(u, "me"), true).catch((e) => setStatus("Не сохранено: " + e)); };
  const play = (id: string, list?: string[]) => {
    autoplay.current = true;
    if (list) setQueue(list);
    if (id === current) audio.current?.play(); else setCurrent(id);
  };
  const toggle = () => { autoplay.current = true; const a = audio.current!; if (a.paused) a.play().catch(() => {}); else a.pause(); };
  const step = (d: number, ended = false) => {
    const a = audio.current!;
    if (ended && repeat === "один") { a.currentTime = 0; a.play(); return; }
    if (d < 0 && a.currentTime > 3) { a.currentTime = 0; return; }
    let i = order.indexOf(current) + d;
    if (i >= order.length && ended && repeat !== "все") return;
    i = (i + order.length) % order.length;
    if (order[i]) play(order[i]);
  };

  useEffect(() => {
    const m = navigator.mediaSession;
    if (!m || !track) return;
    m.metadata = new MediaMetadata({ title: track.title, artist: track.artist, album: track.album });
    m.setActionHandler("play", toggle);
    m.setActionHandler("pause", toggle);
    m.setActionHandler("previoustrack", () => step(-1));
    m.setActionHandler("nexttrack", () => step(1));
  });

  async function add(files: File[]) {
    const list = files.filter((f) => /\.(mp3|flac|aac|m4a|ogg|opus|wav)$/i.test(f.name));
    let failed = 0;
    await navigator.storage?.persist?.();
    for (const [n, f] of list.entries()) {
      setStatus(`Импорт ${n + 1}/${list.length}`);
      try {
        const hash = await crypto.subtle.digest("SHA-256", await f.arrayBuffer());
        const id = [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
        if (await db("tracks", (s) => s.count(id))) continue;
        const { common: m, format } = await parseBlob(f);
        const pic = m.picture?.[0];
        const t: Track = { id, title: m.title || f.name.replace(/\.[^.]+$/, ""), artist: m.artist || "Неизвестный исполнитель", album: m.album || "Без альбома", genre: m.genres?.[0] ?? "", year: m.year, no: m.trackNumber, duration: format.duration ?? 0, added: Date.now(), cover: pic && new Blob([pic.data as BlobPart], { type: pic.format }) };
        await db("files", (s) => s.put(f, id), true);
        await db("tracks", (s) => s.put(t), true);
      } catch { failed++; }
    }
    setTracks(await load());
    setStatus(failed ? `Не удалось добавить: ${failed}` : "");
  }

  async function scan(command: "add_folder" | "rescan") {
    setStatus("Сканирую…");
    try {
      const failed = await invoke<number>(command);
      setTracks(await load());
      setStatus(failed ? `Не удалось прочитать: ${failed}` : "");
    } catch (e) { setStatus("Ошибка: " + e); }
  }

  const [share, setShare] = useState("");
  async function transfer() {
    try {
      if (share) { await invoke("sync_stop"); setShare(""); }
      else setShare(await invoke<string>("sync_start", { user }));
    } catch (e) { setStatus("Ошибка: " + e); }
  }

  async function archive(command: "backup" | "restore") {
    try {
      if (command === "backup") { await invoke("backup", { user: JSON.stringify(user) }); return; }
      if (!(await window.confirm("Заменить каталог и плейлисты данными из копии?"))) return;
      const data = await invoke<string | null>("restore");
      if (!data) return;
      save(JSON.parse(data));
      setTracks(await load());
    } catch (e) { setStatus("Ошибка: " + e); }
  }

  async function toggleMini() {
    setMini(!mini);
    if (!desktop) return;
    try {
      const w = getCurrentWindow();
      await w.setAlwaysOnTop(!mini);
      await w.setMinSize(new LogicalSize(mini ? 900 : 360, mini ? 600 : 160));
      await w.setSize(new LogicalSize(mini ? 1200 : 440, mini ? 760 : 200));
    } catch (e) { setStatus("Ошибка: " + e); }
  }

  async function receive(address: string) {
    try {
      const get = async (path: string) => {
        // Chrome сверяет метку с фактическим адресом: для 127.x ее не ставим
        const local = /^(127\.|localhost)/.test(address.trim()) ? {} : { targetAddressSpace: "local" };
        const r = await fetch("http://" + address.trim() + path, local as RequestInit);
        if (!r.ok) throw new Error(r.status === 403 ? "неверный код" : String(r.status));
        return r;
      };
      const m: { tracks: { id: string; file: string; sha256: string }[]; favs: string[]; playlists: User["lists"] } = await (await get("/manifest")).json();
      for (const t of m.tracks) {
        if (await db("tracks", (s) => s.count(t.sha256))) continue;
        const blob = await (await get("/file/" + t.id)).blob();
        const hash = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
        if ([...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("") !== t.sha256) throw new Error("контрольная сумма не совпала: " + t.file);
        await add([new File([blob], t.file)]);
      }
      const ids = new Map(m.tracks.map((t) => [t.id, t.sha256]));
      const local = (list: string[]) => list.flatMap((x) => ids.get(x) ?? []);
      const lists = [...user.lists];
      for (const p of m.playlists) {
        const i = lists.findIndex((l) => l.name === p.name);
        if (i < 0) lists.push({ ...p, ids: local(p.ids) });
        else lists[i] = { ...lists[i], ids: [...new Set([...lists[i].ids, ...local(p.ids)])] };
      }
      save({ favs: [...new Set([...user.favs, ...local(m.favs)])], lists });
      setStatus(`Получено с ПК, треков: ${m.tracks.length}`);
    } catch (e) { setStatus("Ошибка: " + e); }
  }

  const createList = (name: string | null) => {
    if (name) {
      const id = crypto.randomUUID();
      save({ ...user, lists: [...user.lists, { id, name, ids: creating ? [creating] : [] }] });
      if (!creating) go(id, "");
    }
    setCreating(null);
  };
  const copyList = (l: User["lists"][number]) => save({ ...user, lists: [...user.lists, { id: crypto.randomUUID(), name: l.name + " (копия)", ids: [...l.ids] }] });
  const removeList = async (l: User["lists"][number]) => {
    if (await window.confirm(`Удалить плейлист «${l.name}»? Музыка останется.`)) save({ ...user, lists: user.lists.filter((x) => x.id !== l.id) });
  };

  async function action(t: Track, a: string) {
    if (a === "queue") setQueue((q) => [...q.filter((x) => x !== t.id), t.id]);
    else if (a === "new") setCreating(t.id);
    else if (a === "unqueue") setQueue((q) => q.filter((x) => x !== t.id));
    else if (a === "delete") {
      if (desktop) await invoke("hide", { id: t.id });
      else {
        await db("tracks", (s) => s.delete(t.id), true);
        await db("files", (s) => s.delete(t.id), true);
      }
      setTracks((l) => l.filter((x) => x.id !== t.id));
      setQueue((q) => q.filter((x) => x !== t.id));
    } else save({ ...user, lists: user.lists.map((l) => (l.id !== a ? l : { ...l, ids: l.ids.includes(t.id) ? l.ids.filter((x) => x !== t.id) : [...l.ids, t.id] })) });
  }

  const group = view === "artist" || view === "album" || view === "genre" ? view : null;
  const playlist = user.lists.find((l) => l.id === view);
  const found = (id: string) => byId.get(id) ?? [];
  let shown: Track[] = view === "fav" ? user.favs.flatMap(found) : view === "queue" ? order.flatMap(found) : playlist ? playlist.ids.flatMap(found) : [...tracks];
  if (filter && group) shown = shown.filter((t) => t[group] === filter);
  const q = query.toLowerCase();
  shown = shown.filter((t) => `${t.title} ${t.artist} ${t.album} ${t.year ?? ""} ${t.genre}`.toLowerCase().includes(q));
  if (!playlist && view !== "queue") shown.sort((a, b) => sort === "added" ? b.added - a.added : sort === "year" || sort === "duration" || sort === "no" ? (a[sort] ?? 0) - (b[sort] ?? 0) : a[sort].localeCompare(b[sort]));
  if (view === "album" && filter && sort === "added") shown.sort((a, b) => (a.no ?? 0) - (b.no ?? 0));
  const groups = group && !filter ? [...new Set(tracks.map((t) => t[group] ?? ""))].filter((g) => g.toLowerCase().includes(q)).sort() : null;

  const nav = (id: string, label: string) => <button key={id} className={view === id ? "on" : ""} onClick={() => { setView(id); setFilter(""); setLimit(200); }}>{label}</button>;
  const [bg, card, text, text2, accent] = themes[theme] ?? themes.Signature;

  const controls = <>
        <button className={shuffle ? "on" : ""} aria-label="Случайный порядок" aria-pressed={shuffle} title="Случайный порядок" onClick={() => setShuffle(!shuffle)}>{shuffleIcon}</button>
        <button aria-label="Назад" onClick={() => step(-1)}>⏮</button>
        <button aria-label="Играть или пауза" onClick={toggle}>{playing ? "⏸" : "▶"}</button>
        <button aria-label="Дальше" onClick={() => step(1)}>⏭</button>
        <button className={repeat !== "нет" ? "on" : ""} onClick={() => setRepeat(repeat === "нет" ? "все" : repeat === "все" ? "один" : "нет")} aria-label={"Повтор: " + repeat} title={"Повтор: " + repeat}>{repeat === "один" ? repeatOneIcon : repeatIcon}</button>
        <small>{time(pos)}</small>
        <input aria-label="Позиция" type="range" style={{ flex: 1 }} max={track?.duration || 0} value={pos} onChange={(e) => { audio.current!.currentTime = Number(e.target.value); }} />
  </>;

  return (
    <div className={"app" + (still ? " still" : "") + (compact ? " compact" : "") + (mini ? " mini" : "") + (noNav ? " nonav" : "")} style={{ "--bg": bg, "--card": card, "--t": text, "--t2": text2, "--a": custom || accent, "--nav": (noNav ? 0 : navWidth) + "px", fontSize: Number(size) } as React.CSSProperties}>
      <style>{css}</style>
      <nav>
        <img src={logo} alt={brand.name} style={{ width: "100%", margin: "8px 0 16px" }} />
        {nav("home", "Главная")}{nav("all", "Вся музыка")}{nav("artist", "Исполнители")}{nav("album", "Альбомы")}{nav("genre", "Жанры")}{nav("fav", "Избранное")}{nav("queue", "Очередь")}
        {nav("lists", "Плейлисты")}
        {user.lists.map((l) => nav(l.id, l.name))}
        <button onClick={() => setCreating("")}>+ Новый плейлист</button>
        {desktop ? <><button onClick={() => scan("add_folder")}>Добавить папку</button><button onClick={() => scan("rescan")}>Обновить библиотеку</button><button onClick={transfer}>{share ? "Остановить передачу" : "Передать на телефон"}</button>{share && <p><small>Введите на телефоне:</small><br /><b>{share}</b></p>}<button onClick={() => archive("backup")}>Резервная копия</button><button onClick={() => archive("restore")}>Восстановить</button></> : <>
        <input placeholder="С ПК: адрес/код ⏎" style={{ width: "85%" }} onKeyDown={(e) => { if (e.key === "Enter") receive(e.currentTarget.value); }} />
        <p><small>Добавить файлы</small><input type="file" multiple accept="audio/*,.flac,.opus" onChange={(e) => add([...e.target.files!])} /></p>
        <p><small>Добавить папку</small><input type="file" ref={(el) => el?.setAttribute("webkitdirectory", "")} onChange={(e) => add([...e.target.files!])} /></p>
        </>}
        {nav("settings", "Настройки")}
      </nav>
      <main>
        <button aria-label="Меню" onClick={() => setNoNav(!noNav)}>☰</button>
        <div role="status">{status}</div>
        {view === "home" && <Home tracks={tracks} covers={covers} history={history} play={play} openAlbum={(a) => { setView("album"); setFilter(a); }} />}
        {view === "settings" && <section><h3>Настройки</h3>
          <p>Тема <select value={theme} onChange={(e) => setTheme(e.target.value)}>{Object.keys(themes).map((n) => <option key={n}>{n}</option>)}</select></p>
          <p><label><input type="checkbox" checked={!still} onChange={() => { setStill(!still); localStorage.setItem("mt.still", still ? "" : "1"); }} /> Анимации</label></p>
          <p><label><input type="checkbox" checked={compact} onChange={() => { setCompact(!compact); localStorage.setItem("mt.compact", compact ? "" : "1"); }} /> Компактный список</label></p>
          <p><label><input type="checkbox" checked={panel === "1"} onChange={() => pref("panel", panel === "1" ? "" : "1", setPanel)} /> Правая панель</label></p>
          <p>Акцент <input type="color" value={custom || themes[theme]?.[4] || brand.colors.accent} onChange={(e) => pref("accent", e.target.value, setCustom)} /><button onClick={() => pref("accent", "", setCustom)}>Как в теме</button></p>
          <p>Размер текста <select value={size} onChange={(e) => pref("size", e.target.value, setSize)}>{["12", "14", "16", "18"].map((n) => <option key={n}>{n}</option>)}</select></p>
          <p>Ширина меню <input type="range" min={180} max={360} value={navWidth} onChange={(e) => pref("nav", e.target.value, setNavWidth)} /></p>
        </section>}
        {view === "lists" && <Playlists lists={user.lists} covers={covers} open={(id) => go(id, "")} play={play} create={() => setCreating("")} copy={copyList} remove={removeList} />}
        <div hidden={view === "home" || view === "settings" || view === "lists"}>
        <input placeholder="Поиск" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
          <option value="added">Сначала новые</option><option value="title">По названию</option><option value="artist">По исполнителю</option><option value="album">По альбому</option><option value="year">По году</option><option value="duration">По длительности</option><option value="no">По номеру</option>
        </select>
        {playlist && <>
          <input key={playlist.id} defaultValue={playlist.name} onBlur={(e) => save({ ...user, lists: user.lists.map((l) => l.id === playlist.id ? { ...l, name: e.target.value.trim() || l.name } : l) })} />
          <button onClick={async () => { if (await window.confirm("Удалить плейлист? Музыка останется.")) { save({ ...user, lists: user.lists.filter((l) => l.id !== playlist.id) }); setView("all"); } }}>Удалить плейлист</button>
        </>}
        {(playlist || (group && filter)) && <Header title={playlist?.name ?? filter} kind={playlist ? "Плейлист" : view === "artist" ? "Исполнитель" : view === "genre" ? "Жанр" : "Альбом"} list={shown} covers={covers} play={play} />}
        {view === "artist" && filter && <div>{[...new Set(tracks.filter((t) => t.artist === filter).map((t) => t.album))].map((a) => <button key={a} onClick={() => go("album", a)}>💿 {a}</button>)}</div>}
        {playlist && <AddTracks key={playlist.id} tracks={tracks} has={playlist.ids} toggle={(t) => action(t, playlist.id)} />}
        {playlist && <button onClick={() => save({ ...user, lists: [...user.lists, { id: crypto.randomUUID(), name: playlist.name + " (копия)", ids: [...playlist.ids] }] })}>Копировать плейлист</button>}
        {view === "album" && filter && filter !== "Без альбома" && shown[0] && <CoverPicker key={filter} artist={shown[0].artist} album={filter} ids={tracks.filter((t) => t.album === filter && t.artist === shown[0].artist).map((t) => t.id)} done={async () => setTracks(await load())} />}
        {groups ? groups.map((g) => <button key={g} onClick={() => setFilter(g)}>{g}</button>) : <table><tbody>
          {shown.slice(0, limit).map((t) => <tr key={t.id} className={t.id === current ? "on" : ""} onDoubleClick={() => play(t.id, view === "queue" ? undefined : shown.map((x) => x.id))}>
            <td>{covers.has(t.id) && <img src={covers.get(t.id)} alt="" />}</td>
            <td><button aria-label={"Играть " + t.title} onClick={() => play(t.id, view === "queue" ? undefined : shown.map((x) => x.id))}>▶</button></td>
            <td>{t.title}<br /><small>{t.artist} · {t.album}</small></td>
            <td><small>{time(t.duration)}</small></td>
            <td><button aria-label="Избранное" onClick={() => save({ ...user, favs: user.favs.includes(t.id) ? user.favs.filter((x) => x !== t.id) : [...user.favs, t.id] })}>{user.favs.includes(t.id) ? "♥" : "♡"}</button>
              <select aria-label="Действия" value="" onChange={(e) => action(t, e.target.value)}>
                <option value="">⋯</option><option value="queue">В очередь</option><option value="new">+ Новый плейлист с этим треком</option><option value="unqueue">Убрать из очереди</option>
                {user.lists.map((l) => <option key={l.id} value={l.id}>{l.ids.includes(t.id) ? "Убрать из: " : "В плейлист: "}{l.name}</option>)}
                <option value="delete">Удалить из библиотеки</option>
              </select>
              {playlist && <button aria-label="Выше" onClick={() => { const ids = [...playlist.ids], i = ids.indexOf(t.id); if (i > 0) { [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]]; save({ ...user, lists: user.lists.map((l) => l.id === playlist.id ? { ...l, ids } : l) }); } }}>↑</button>}
            </td>
          </tr>)}
        </tbody></table>}
        {!groups && shown.length > limit && <button onClick={() => setLimit(limit + 200)}>Показать ещё</button>}
        </div>
      </main>
      {panel === "1" && track && <Panel track={track} tracks={tracks} covers={covers} go={go} close={() => pref("panel", "", setPanel)} liked={user.favs.includes(track.id)} like={() => save({ ...user, favs: user.favs.includes(track.id) ? user.favs.filter((x) => x !== track.id) : [...user.favs, track.id] })} />}
      <footer>
        {track && covers.has(track.id) && <img src={covers.get(track.id)} alt="" />}
        <button style={{ minWidth: 180, textAlign: "left" }} aria-label="Открыть плеер" disabled={!track} onClick={() => setFull(true)}>{track?.title ?? "Ничего не играет"}<br /><small>{track?.artist}</small></button>
        {controls}
        <input aria-label="Громкость" type="range" max={1} step={0.01} defaultValue={store("vol", "1")} onChange={(e) => { audio.current!.volume = Number(e.target.value); localStorage.setItem("mt.vol", e.target.value); }} />
        <button onClick={toggleMini}>{mini ? "Развернуть" : "Мини"}</button>
        <audio ref={audio} onPlay={() => { setPlaying(true); const h = [current, ...history.filter((x) => x !== current)].slice(0, 8); setHistory(h); localStorage.setItem("mt.history", JSON.stringify(h)); }} onPause={() => setPlaying(false)} onEnded={() => step(1, true)}
          onLoadedMetadata={(e) => { e.currentTarget.volume = Number(store("vol", "1")); }}
          onTimeUpdate={(e) => { setPos(e.currentTarget.currentTime); localStorage.setItem("mt.pos", String(e.currentTarget.currentTime)); }}
          onError={() => setStatus("Формат не поддерживается (например, ALAC)")} />
      </footer>
      {creating !== null && <NewList done={createList} />}
      {full && track && <Full track={track} src={covers.get(track.id)} close={() => setFull(false)}>
        <button aria-label="Нравится" onClick={() => save({ ...user, favs: user.favs.includes(track.id) ? user.favs.filter((x) => x !== track.id) : [...user.favs, track.id] })}>{user.favs.includes(track.id) ? "♥" : "♡"}</button>
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", alignItems: "center", gap: 8 }}>{controls}</div>
      </Full>}
    </div>
  );
}
