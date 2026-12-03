// Renders the hub's app icons (home screen, PWA, favicon) from the design tokens. Run: node scripts/icons.mjs
// The PNGs are committed; rerun only when the mark or the tokens change.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const out = path.join(import.meta.dirname, "../public/icons");
mkdirSync(out, { recursive: true });

// The mesh mark: a triangular lattice of six nodes, the hub in blue. Keep in sync with Logo in
// src/components/shell/icons.tsx.
const MARK = `<path d="M256 86L180 218 M256 86L332 218 M180 218L332 218 M180 218L104 350 M180 218L256 350 M332 218L256 350 M332 218L408 350 M104 350L256 350 M256 350L408 350" fill="none" stroke="#fff" stroke-opacity="0.9" stroke-width="17" stroke-linecap="round"/><circle cx="256" cy="86" r="23" fill="#fff"/><circle cx="180" cy="218" r="23" fill="#fff"/><circle cx="104" cy="350" r="23" fill="#fff"/><circle cx="256" cy="350" r="23" fill="#fff"/><circle cx="408" cy="350" r="23" fill="#fff"/><circle cx="332" cy="218" r="30" fill="#0A84FF" stroke="#fff" stroke-width="10"/>`;

/** The mark on a graphite tile. `full` fills the square and shrinks the mark into the safe zone (iOS and
 * maskable icons crop corners themselves). */
const svg = (full) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2A2D35"/><stop offset="1" stop-color="#0E0F13"/></linearGradient></defs>
  <rect width="512" height="512" rx="${full ? 0 : 114}" fill="url(#g)"/>
  ${full ? "" : '<rect x="1" y="1" width="510" height="510" rx="113" fill="none" stroke="#fff" stroke-opacity="0.08" stroke-width="2"/>'}
  <g transform="translate(256 256) scale(${full ? 0.72 : 0.84}) translate(-256 -256)">${MARK}</g>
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
