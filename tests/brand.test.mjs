import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const { colors } = JSON.parse(read("shared/brand.json"));

test("Android использует цвета из shared/brand.json", () => {
  const xml = read("android/app/src/main/res/values/values.xml");
  for (const [name, hex] of Object.entries(colors)) assert.ok(xml.includes(`<color name="${name}">${hex}</color>`), name);
});

test("Окно Desktop имеет фирменный фон", () => {
  const conf = JSON.parse(read("desktop/src-tauri/tauri.conf.json"));
  assert.equal(conf.app.windows[0].backgroundColor, colors.background);
});
