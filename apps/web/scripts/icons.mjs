// Renders the hub's app icons (home screen, PWA, favicon) from the design tokens. Run: node scripts/icons.mjs
// The PNGs are committed; rerun only when the mark or the tokens change.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const out = path.join(import.meta.dirname, "../public/icons");
mkdirSync(out, { recursive: true });

// The mesh mark: six nodes in a ring, each linked to the hub at the centre. Keep in sync with Logo in
// src/components/shell/icons.tsx.
const MARK = `<path d="M256 106 L386 181 L386 331 L256 406 L126 331 L126 181Z" fill="none" stroke="#fff" stroke-width="18" stroke-linejoin="round" opacity="0.55"/><path d="M256 256L256 106 M256 256L386 181 M256 256L386 331 M256 256L256 406 M256 256L126 331 M256 256L126 181" stroke="#fff" stroke-width="14" stroke-linecap="round" opacity="0.8"/><g fill="#fff"><circle cx="256" cy="106" r="30"/><circle cx="386" cy="181" r="30"/><circle cx="386" cy="331" r="30"/><circle cx="256" cy="406" r="30"/><circle cx="126" cy="331" r="30"/><circle cx="126" cy="181" r="30"/><circle cx="256" cy="256" r="50"/></g>`;

/** The mark on a system-blue tile. `full` fills the square and shrinks the mark into the safe zone (iOS and
 * maskable icons crop corners themselves). */
const svg = (full) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3D9BFF"/><stop offset="1" stop-color="#0062D6"/></linearGradient></defs>
  <rect width="512" height="512" rx="${full ? 0 : 114}" fill="url(#g)"/>
  <g transform="translate(256 256) scale(${full ? 0.78 : 0.86}) translate(-256 -256)">${MARK}</g>
</svg>`;

writeFileSync(path.join(out, "icon.svg"), svg(false));
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, size, full] of [
  ["icon-192.png", 192, false],
  ["icon-512.png", 512, false],
  ["maskable-512.png", 512, true],
  ["apple-touch-icon.png", 180, true],
]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg(full)}`);
  await page.screenshot({ path: path.join(out, name), omitBackground: true });
}
await browser.close();
console.log("icons written to", out);
