import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// всё в один файл: такой MyTunes.html открывается без сервера и установки
export default defineConfig({ base: "./", plugins: [react()], publicDir: false, build: { outDir: "dist-portable", assetsInlineLimit: 100_000_000, modulePreload: false, rolldownOptions: { output: { codeSplitting: false } } } });
