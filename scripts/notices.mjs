// Формирует THIRD_PARTY_NOTICES.md и падает, если лицензия вне согласованного списка.
import { execSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const run = (c) => execSync(c, { encoding: "utf8", maxBuffer: 1e9 });
const ok = ["MIT", "MIT-0", "Apache-2.0", "Apache-2.0 WITH LLVM-exception", "BSD-2-Clause", "BSD-3-Clause", "ISC", "CC0-1.0", "0BSD", "Unlicense", "OFL-1.1", "MPL-2.0", "Unicode-3.0", "Zlib"];
const allowed = (e = "") => e.replaceAll("/", " OR ").split(/\s+AND\s+/).every((p) => p.replace(/[()]/g, "").split(/\s+OR\s+/).some((l) => ok.includes(l.trim())));
const manifest = "--manifest-path desktop/src-tauri/Cargo.toml";

const packages = run("npm ls --omit=dev --all --parseable").trim().split("\n").slice(1)
  .map((dir) => ({ dir, ...JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) }))
  .filter((p) => !p.private)
  .map((p) => ({ name: p.name, version: p.version, license: p.license, url: p.repository?.url ?? p.homepage ?? "", dir: p.dir }));
const used = new Set(run(`cargo tree ${manifest} -e normal --target x86_64-pc-windows-msvc --prefix none -f "{p}"`).split("\n").map((l) => l.split(" ").slice(0, 2).join(" ")));
for (const p of JSON.parse(run(`cargo metadata ${manifest} --format-version 1`)).packages)
  if (p.name !== "mytunes" && used.has(`${p.name} v${p.version}`)) packages.push({ name: p.name, version: p.version, license: p.license, url: p.repository ?? "", dir: dirname(p.manifest_path) });

const texts = new Map();
for (const p of packages)
  for (const f of readdirSync(p.dir).filter((f) => /^(licen[cs]e|copying|notice|unlicense).*(?<!\.rs)$/i.test(f))) {
    let t;
    try { t = readFileSync(join(p.dir, f), "utf8").trim(); } catch { continue; }
    texts.set(t, [...(texts.get(t) ?? []), `${p.name} ${p.version}`]);
  }

writeFileSync("THIRD_PARTY_NOTICES.md", `# Сторонние компоненты MyTunes

Формируется командой \`npm run notices\`. Android: AndroidX, Jetpack Compose, Media3, Kotlin, Guava (Apache-2.0), транзитивные зависимости пока не проверяются. SQLite внутри Desktop: Public Domain.

| Пакет | Версия | Лицензия | Исходный код |
|---|---|---|---|
${packages.map((p) => `| ${p.name} | ${p.version} | ${p.license ?? "?"} | ${p.url} |`).join("\n")}

## Тексты лицензий
${[...texts].map(([t, who]) => `\n### ${who.join(", ")}\n\n~~~\n${t}\n~~~\n`).join("")}`);

const bad = packages.filter((p) => !allowed(p.license));
console.log(`пакетов: ${packages.length}, вне списка: ${bad.length}`, bad.map((p) => `${p.name} (${p.license})`).join(", "));
process.exit(bad.length ? 1 : 0);
