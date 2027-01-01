import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

execSync("npx vite build --config vite.portable.config.ts", { cwd: "web", stdio: "inherit" });
const dir = "web/dist-portable/";
const html = readFileSync(dir + "index.html", "utf8")
  .replace(/<link rel="manifest"[^>]*>/, "")
  .replace(/<script type="module" crossorigin src="\.\/(.+?)"><\/script>/, (_, file) => `<script type="module">${readFileSync(dir + file, "utf8").replaceAll("</script", "<\\/script")}</script>`);
if (/<script[^>]+src=/.test(html)) throw new Error("скрипт не встроен");
writeFileSync("MyTunes.html", html);
