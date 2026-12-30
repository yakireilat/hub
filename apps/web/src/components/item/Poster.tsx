"use client";

import { useState } from "react";
import { Icon } from "@/components/shell/icons";

/** A request's poster; the film icon stands in when there is none or it doesn't load. Decorative: the title is beside it. */
export function Poster({ src, large }: { src?: string; large: boolean }) {
  const [broken, setBroken] = useState<string>();
  const box = `${large ? "h-[93px] w-[62px]" : "h-[51px] w-[34px]"} flex-none rounded-md bg-raised`;
  if (src && src !== broken) return <img src={src} alt="" loading="lazy" onError={() => setBroken(src)} className={`${box} object-cover`} />;
  return (
    <span aria-hidden="true" className={`${box} flex items-center justify-center text-muted`}>
      <Icon name="media" size={large ? 24 : 18} />
    </span>
  );
}
