import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { color, status } from "./index";

const css = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");
const kebab = (k: string) => k.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());

function block(theme: "dark" | "light") {
  const start = css.indexOf(`[data-theme="${theme}"]`);
  return css.slice(start, css.indexOf("}", start));
}

describe("tokens.css matches index.ts", () => {
  for (const theme of ["dark", "light"] as const) {
    it(`${theme} theme`, () => {
      const b = block(theme);
      for (const [k, v] of Object.entries({ ...color[theme], ...status[theme] })) {
        expect(b, `--hub-${kebab(k)}`).toContain(`--hub-${kebab(k)}: ${v};`);
      }
    });
  }
});

/** WCAG contrast ratio of two #RRGGBB colours. */
function contrast(a: string, b: string) {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe("readable colours", () => {
  for (const theme of ["dark", "light"] as const) {
    const c = color[theme];
    it(`${theme}: text at least 4.5:1, edges of text fields 3:1`, () => {
      for (const [text, on] of [
        ["onAccent", "fill"],
        ["onAccent", "fillHover"],
        ["accentSoft", "raised"],
        ["muted", "ground"],
        ["muted", "surface"],
        ["muted", "raised"],
      ] as const)
        expect(contrast(c[text], c[on]), `${text} on ${on}`).toBeGreaterThanOrEqual(4.5);
      for (const on of ["ground", "surface"] as const) expect(contrast(c.edge, c[on]), `edge on ${on}`).toBeGreaterThanOrEqual(3);
    });
  }
});
