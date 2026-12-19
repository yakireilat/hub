// Renders the hub's app icons (home screen, PWA, favicon) from the design tokens. Run: node scripts/icons.mjs
// The PNGs are committed; rerun only when the mark or the tokens change.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const out = path.join(import.meta.dirname, "../public/icons");
mkdirSync(out, { recursive: true });

// The mascot: a hood with the spider for a face, on a 240 grid. Keep in sync with Logo in
// src/components/shell/icons.tsx and the two pages in deploy/auth.
const mirrored = (path) => `${path}<g transform="matrix(-1 0 0 1 240 0)">${path}</g>`;
const HALF = "M120 12C97 12 83 25 76 46L50 124C46 136 47 142 56 147L120 184Z";
const MARK = `<path d="${HALF}" fill="#636366"/><path d="${HALF}" fill="#8E8E93" transform="matrix(-1 0 0 1 240 0)"/><path d="M120 38C111 38 106 43 98 49L88 57C82 62 80 68 78 77L72 108L58 134C56 138 57 140 60 142L120 174L180 142C183 140 184 138 182 134L168 108L162 77C160 68 158 62 152 57L142 49C134 43 129 38 120 38Z" fill="#111113"/><path d="M120 12V39" stroke="#111113" stroke-width="3"/><g transform="translate(67.2 46.2) scale(.44)"><g fill="none" stroke="#0A84FF" stroke-width="13" stroke-linejoin="round">${mirrored('<path d="M104 112L38 100V72L111 30M108 100L74 86L112 63M104 128L38 140V168L111 210M108 140L74 154L112 177"/>')}</g><path fill-rule="evenodd" d="M120 84L148 102V138L120 156L92 138V102ZM120 103A11 11 0 0 0 113.5 123L110 140H130L126.5 123A11 11 0 0 0 120 103Z" fill="#0A84FF"/></g>`;

/** The mascot on a graphite tile. `full` fills the square and shrinks it into the safe zone (iOS and
 * maskable icons crop corners themselves). */
const tile = (full) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2A2D35"/><stop offset="1" stop-color="#0E0F13"/></linearGradient></defs>
  <rect width="512" height="512" rx="${full ? 0 : 114}" fill="url(#g)"/>
  ${full ? "" : '<rect x="1" y="1" width="510" height="510" rx="113" fill="none" stroke="#fff" stroke-opacity="0.08" stroke-width="2"/>'}
  <g transform="translate(256 256) scale(${full ? 1.85 : 2.15}) translate(-120 -98)">${MARK}</g>
</svg>`;

/** The browser tab's icon: only the spider, without its inner legs, so it still reads at 16 px. */
const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="16 16 208 208"><g fill="none" stroke="#0A84FF" stroke-width="20" stroke-linejoin="round">${mirrored('<path d="M106 108L36 98V70L110 28M106 132L36 142V170L110 212"/>')}</g><path fill-rule="evenodd" d="M120 76L158 99V141L120 164L82 141V99ZM120 102A18 18 0 1 0 120.1 102Z" fill="#0A84FF"/></svg>
`;

writeFileSync(path.join(out, "icon.svg"), favicon);
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [name, size, full] of [
  ["icon-192.png", 192, false],
  ["icon-512.png", 512, false],
  ["maskable-512.png", 512, true],
  ["apple-touch-icon.png", 180, true],
]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${tile(full)}`);
  await page.screenshot({ path: path.join(out, name), omitBackground: true });
}
await browser.close();
console.log("icons written to", out);
