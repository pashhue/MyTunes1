import { useEffect, useState, type ReactNode } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { db, type Track, type User } from "./db";

type Play = (id: string, list?: string[]) => void;

// без обложки рисуем абстрактную: цвет зависит от названия
export function Cover({ src, name }: { src?: string; name: string }) {
  const hue = [...name].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  return src ? <img className="art" src={src} alt="" /> : <div className="art" style={{ background: `linear-gradient(135deg, hsl(${hue} 45% 35%), hsl(${hue + 60} 45% 18%))` }} />;
}

export function Home({ tracks, covers, history, play, openAlbum }: { tracks: Track[]; covers: Map<string, string>; history: string[]; play: Play; openAlbum: (a: string) => void }) {
  const byId = new Map(tracks.map((t) => [t.id, t]));
  const card = (t: Track, title: string, onClick: () => void) => (
    <button key={t.id} className="card" onClick={onClick}><Cover src={covers.get(t.id)} name={t.album} /><span className="cap">{title}<br /><small>{t.artist}</small></span></button>
  );
  const row = (title: string, list: Track[]) => list.length > 0 && <section><h3>{title}</h3><div className="grid">{list.map((t) => card(t, t.title, () => play(t.id, list.map((x) => x.id))))}</div></section>;
  const recent = [...tracks].sort((a, b) => b.added - a.added).slice(0, 8);
  const albums = [...new Map(tracks.map((t) => [t.album, t])).values()].slice(0, 12);
  return <>
    {!tracks.length && <p>Добавьте музыку кнопками слева.</p>}
    {row("Недавно прослушанное", history.flatMap((id) => byId.get(id) ?? []))}
    {row("Недавно добавленное", recent)}
    {albums.length > 0 && <section><h3>Альбомы</h3><div className="grid">{albums.map((t) => card(t, t.album, () => openAlbum(t.album)))}</div></section>}
  </>;
}

export function Full({ track, src, close, children }: { track: Track; src?: string; close: () => void; children: ReactNode }) {
  const [tint, setTint] = useState("42 32 12");
  useEffect(() => {
    setTint("42 32 12");
    if (!src) return;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const g = document.createElement("canvas").getContext("2d")!;
      g.drawImage(img, 0, 0, 1, 1);
      try { setTint([...g.getImageData(0, 0, 1, 1).data.slice(0, 3)].join(" ")); } catch { /* цвет по умолчанию */ }
    };
    img.src = src;
  }, [src]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [close]);
  return (
    <div className="full" role="dialog" aria-label="Сейчас играет" style={{ background: `linear-gradient(#000a, #000a), rgb(${tint})` }}>
      <button aria-label="Свернуть" onClick={close}>⌄</button>
      <Cover src={src} name={track.album} />
      <h2>{track.title}</h2>
      <p>{track.artist} · {track.album}</p>
      {children}
    </div>
  );
}

export function CoverPicker({ artist, album, ids, done }: { artist: string; album: string; ids: string[]; done: () => void }) {
  const [found, setFound] = useState<string[]>([]);
  const [status, setStatus] = useState("");
  const fail = (e: unknown) => setStatus("Ошибка: " + e);
  async function search() {
    setStatus("Ищу…");
    const clean = (s: string) => s.replace(/["\\]/g, " ");
    const query = encodeURIComponent(`release:"${clean(album)}" AND artist:"${clean(artist)}"`);
    const r = await fetch(`https://musicbrainz.org/ws/2/release/?fmt=json&limit=6&query=${query}`);
    if (!r.ok) throw new Error(String(r.status));
    const list: string[] = (await r.json()).releases.map((x: { id: string }) => x.id);
    setFound(list);
    setStatus(list.length ? "Выберите обложку (Cover Art Archive):" : "Релизы не найдены");
  }
  async function apply(blob: Blob) {
    if (isTauri()) await invoke("set_cover", { ids, data: Array.from(new Uint8Array(await blob.arrayBuffer())) });
    else for (const id of ids) {
      const t = await db<Track>("tracks", (s) => s.get(id));
      await db("tracks", (s) => s.put({ ...t, cover: blob }), true);
    }
    setFound([]);
    setStatus("");
    done();
  }
  return (
    <div>
      <button onClick={() => search().catch(fail)}>Найти обложку</button>
      <label>Из файла <input type="file" accept="image/*" style={{ width: "auto" }} onChange={(e) => { const f = e.target.files?.[0]; if (f) apply(f).catch(fail); }} /></label>
      <small>{status}</small>
      <div className="grid">{found.map((id) => {
        const url = `https://coverartarchive.org/release/${id}/front-250`;
        return <button key={id} className="card" aria-label="Взять эту обложку" onClick={() => fetch(url).then((r) => (r.ok ? r.blob() : Promise.reject(r.status))).then(apply).catch(fail)}>
          <img className="art" src={url} alt="" onError={(e) => { e.currentTarget.parentElement!.hidden = true; }} />
        </button>;
      })}</div>
    </div>
  );
}

export function Header({ title, kind, list, covers, play }: { title: string; kind: string; list: Track[]; covers: Map<string, string>; play: Play }) {
  const ids = list.map((t) => t.id);
  const minutes = Math.round(list.reduce((a, t) => a + t.duration, 0) / 60);
  return (
    <div className="head">
      <div style={{ width: 120 }}><Cover src={covers.get(list.find((t) => covers.has(t.id))?.id ?? "")} name={title} /></div>
      <div>
        <small>{kind}</small>
        <h2>{title}</h2>
        <p>Треков: {list.length} · {minutes} мин</p>
        <button disabled={!ids.length} onClick={() => play(ids[0], ids)}>▶ Слушать</button>
        <button disabled={!ids.length} onClick={() => { const mixed = [...ids].sort(() => Math.random() - 0.5); play(mixed[0], mixed); }}>Перемешать</button>
      </div>
    </div>
  );
}

export function Panel({ track, tracks, covers, liked, like, close, go }: { track: Track; tracks: Track[]; covers: Map<string, string>; liked: boolean; like: () => void; close: () => void; go: (view: string, filter: string) => void }) {
  const albums = [...new Set(tracks.filter((t) => t.artist === track.artist).map((t) => t.album))];
  return (
    <aside>
      <button aria-label="Скрыть панель" onClick={close}>✕</button>
      <Cover src={covers.get(track.id)} name={track.album} />
      <h3>{track.title}</h3>
      <button onClick={() => go("artist", track.artist)}>{track.artist}</button>
      <button onClick={() => go("album", track.album)}>{track.album}</button>
      <button aria-label="Нравится (панель)" onClick={like}>{liked ? "♥" : "♡"}</button>
      <p><small>Альбомы исполнителя в вашей библиотеке</small></p>
      {albums.map((a) => <button key={a} onClick={() => go("album", a)}>{a}</button>)}
    </aside>
  );
}

const icon = (d: string, inner?: ReactNode) => <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} />{inner}</svg>;
export const shuffleIcon = icon("M3 7h4c5 0 5 10 10 10h4M3 17h4c5 0 5-10 10-10h4M18 4l3 3-3 3M18 14l3 3-3 3");
const loop = "M4 12V9a3 3 0 0 1 3-3h13M17 3l3 3-3 3M20 12v3a3 3 0 0 1-3 3H4M7 21l-3-3 3-3";
export const repeatOneIcon = icon(loop, <text x="12" y="15.6" textAnchor="middle" fontSize="10" fontWeight="700" fill="currentColor" stroke="none">1</text>);
export const repeatIcon = icon("M4 12V9a3 3 0 0 1 3-3h13M17 3l3 3-3 3M20 12v3a3 3 0 0 1-3 3H4M7 21l-3-3 3-3");

type List = User["lists"][number];

export function Playlists({ lists, covers, open, play, create, copy, remove }: { lists: List[]; covers: Map<string, string>; open: (id: string) => void; play: Play; create: () => void; copy: (l: List) => void; remove: (l: List) => void }) {
  return (
    <section>
      <h3>Плейлисты</h3>
      <button onClick={create}>+ Создать плейлист</button>
      {!lists.length && <p>Пока пусто. Создайте плейлист и добавьте в него треки.</p>}
      <div className="grid">{lists.map((l) => (
        <div key={l.id} className="card">
          <button className="tile" aria-label={"Открыть " + l.name} onClick={() => open(l.id)}>
            <Cover src={covers.get(l.ids.find((id) => covers.has(id)) ?? "")} name={l.name} />
            <span className="cap">{l.name}<br /><small>Треков: {l.ids.length}</small></span>
          </button>
          <button disabled={!l.ids.length} aria-label={"Слушать " + l.name} onClick={() => play(l.ids[0], l.ids)}>▶</button>
          <button onClick={() => copy(l)}>Копия</button>
          <button aria-label={"Удалить " + l.name} onClick={() => remove(l)}>✕</button>
        </div>
      ))}</div>
    </section>
  );
}

export function AddTracks({ tracks, has, toggle }: { tracks: Track[]; has: string[]; toggle: (t: Track) => void }) {
  const [q, setQ] = useState("");
  const found = tracks.filter((t) => `${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q.toLowerCase())).slice(0, 100);
  return (
    <details>
      <summary>+ Добавить треки</summary>
      <input placeholder="Найти трек" value={q} onChange={(e) => setQ(e.target.value)} />
      {found.map((t) => <label key={t.id} style={{ display: "block" }}><input type="checkbox" checked={has.includes(t.id)} onChange={() => toggle(t)} /> {t.title} <small>{t.artist}</small></label>)}
    </details>
  );
}

export function NewList({ done }: { done: (name: string | null) => void }) {
  const [name, setName] = useState("");
  return (
    <div className="modal" role="dialog" aria-label="Новый плейлист">
      <div>
        <h3>Новый плейлист</h3>
        <input autoFocus placeholder="Название" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && name.trim()) done(name.trim()); if (e.key === "Escape") done(null); }} />
        <button disabled={!name.trim()} onClick={() => done(name.trim())}>Создать</button>
        <button onClick={() => done(null)}>Отмена</button>
      </div>
    </div>
  );
}
