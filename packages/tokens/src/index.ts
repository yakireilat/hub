/**
 * Design tokens — the only source of colour, type and spacing for the hub.
 * System-native look: grouped grey grounds, white or near-black cards, one blue accent, the system font.
 */

export const color = {
  dark: {
    ground: "#000000",
    /** Sidebar, toolbar and tab bar: translucent, blurred over what scrolls beneath (the `material` utility). */
    rail: "rgba(28, 28, 30, 0.72)",
    surface: "#1C1C1E",
    raised: "#2C2C2E",
    border: "rgba(84, 84, 88, 0.55)",
    divider: "rgba(84, 84, 88, 0.4)",
    /** Around text fields, so the box stands out from its card or ground (3:1). */
    edge: "#6E6E73",
    text: "#FFFFFF",
    textSoft: "#D1D1D6",
    muted: "#98989F",
    accent: "#0A84FF",
    accentSoft: "#409CFF",
    /** Behind white text or a white icon, where `accent` is too light for them. */
    fill: "#0A74E4",
    fillHover: "#0A69CF",
    onAccent: "#FFFFFF",
    /** The mascot's hood: its left half, and the lit right half. */
    hood: "#636366",
    hoodLit: "#8E8E93",
  },
  light: {
    ground: "#F2F2F7",
    rail: "rgba(246, 246, 248, 0.78)",
    surface: "#FFFFFF",
    raised: "#E9E9EE",
    border: "rgba(60, 60, 67, 0.18)",
    divider: "rgba(60, 60, 67, 0.12)",
    edge: "#7C7C81",
    text: "#000000",
    textSoft: "#3A3A3F",
    /** Darker than the platform's secondary label, so 13 px text passes WCAG AA on white, on raised and on a selected row. */
    muted: "#636367",
    accent: "#0062CC",
    accentSoft: "#004FA3",
    fill: "#0062CC",
    fillHover: "#004FA3",
    onAccent: "#FFFFFF",
    hood: "#2C2C2E",
    hoodLit: "#48484A",
  },
} as const;

/** Status colours. Always shown with a shape and a word, never alone. */
export const status = {
  dark: { up: "#30D158", slow: "#FF9F0A", failed: "#FF453A", info: "#64D2FF", idle: "#98989F" },
  light: { up: "#248A3D", slow: "#B25000", failed: "#D70015", info: "#0071A4", idle: "#636367" },
} as const;

/** The device's own UI font: SF Pro on Apple devices, Segoe UI Variable on Windows, Roboto on Android. Never embedded. */
export const font = {
  sans: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable Text", "Segoe UI", system-ui, Roboto, "Helvetica Neue", sans-serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
} as const;

/** 4 px base spacing scale. */
export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 7: 28, 8: 32 } as const;

/** Controls, list groups, modules, sheets. */
export const radius = { sm: 8, md: 12, lg: 18, xl: 22, pill: 999 } as const;

/** Minimum touch target, px. */
export const touch = 44;

export type ThemeName = keyof typeof color;
