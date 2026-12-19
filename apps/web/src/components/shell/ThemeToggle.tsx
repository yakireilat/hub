"use client";

import { useEffect, useLayoutEffect, useState } from "react";

type Choice = "system" | "light" | "dark";
const ORDER: Choice[] = ["system", "light", "dark"];

/** The choice lives in a cookie (Authelia needs cookies, so they always work here) and in localStorage. */
function stored(): Choice {
  const c = /(?:^|; )hub-theme=(light|dark)/.exec(document.cookie)?.[1];
  if (c === "light" || c === "dark") return c;
  try {
    const v = localStorage.getItem("hub-theme");
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

function save(c: Choice) {
  document.cookie = c === "system" ? "hub-theme=; path=/; max-age=0" : `hub-theme=${c}; path=/; max-age=31536000; samesite=lax`;
  try {
    if (c === "system") localStorage.removeItem("hub-theme");
    else localStorage.setItem("hub-theme", c);
  } catch {
    // Storage blocked: the cookie still keeps the choice.
  }
}

function apply(choice: Choice) {
  const dark = choice === "dark" || (choice === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

export function ThemeToggle() {
  const [choice, setChoice] = useState<Choice>("system");

  // Also puts the theme back on <html>, before paint. If a browser extension edits the page before React starts,
  // React rebuilds the whole document and drops the attribute the boot script set, which would leave light.
  useLayoutEffect(() => {
    const c = stored();
    setChoice(c);
    apply(c);
  }, []);

  // Follow the device while the choice is "system".
  useEffect(() => {
    if (choice !== "system") return;
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const on = () => apply("system");
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [choice]);

  function next() {
    const c = ORDER[(ORDER.indexOf(choice) + 1) % ORDER.length] ?? "system";
    setChoice(c);
    apply(c);
    save(c);
  }

  const label = { system: "Appearance: automatic", light: "Appearance: light", dark: "Appearance: dark" }[choice];
  return (
    <button
      type="button"
      onClick={next}
      aria-label={label}
      title={label}
      className="flex size-11 items-center justify-center rounded-full text-accent hover:bg-raised"
    >
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        {choice === "system" ? (
          <>
            <circle cx="12" cy="12" r="8" />
            <path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" />
          </>
        ) : choice === "light" ? (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
          </>
        ) : (
          <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
        )}
      </svg>
    </button>
  );
}

/** Inline before paint: the stored choice, else the device's setting, so there is never a wrong-theme flash. */
export const themeBootScript = `try{var m=/(?:^|; )hub-theme=(light|dark)/.exec(document.cookie),t=m?m[1]:null;if(!t)try{t=localStorage.getItem("hub-theme")}catch(e){}if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.dataset.theme=t}catch(e){}`;
