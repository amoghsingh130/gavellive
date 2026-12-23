"use client";

import { useEffect, useState } from "react";
import { formatCountdown } from "@/lib/format";
import { useNow } from "./useNow";

/**
 * Live countdown to `endsAt`. Flashes when `endsAt` jumps forward, which is the
 * visible sign of an anti-snipe extension.
 */
export default function CountdownTimer({
  endsAt,
  ended,
  className = "",
  onExpire,
}: {
  endsAt: string;
  ended?: boolean;
  className?: string;
  onExpire?: () => void;
}) {
  const now = useNow();
  const [prevEndsAt, setPrevEndsAt] = useState(endsAt);
  const [extensions, setExtensions] = useState(0);
  if (endsAt !== prevEndsAt) {
    setPrevEndsAt(endsAt);
    if (Date.parse(endsAt) > Date.parse(prevEndsAt)) setExtensions(extensions + 1);
  }

  const remaining = ended ? 0 : Math.max(0, Date.parse(endsAt) - now);
  const isOver = remaining === 0;

  useEffect(() => {
    if (isOver && !ended) onExpire?.();
  }, [isOver, ended, onExpire]);

  return (
    <span
      key={extensions} // remount to replay the flash
      suppressHydrationWarning // server and browser clocks differ slightly
      className={`nums inline-flex items-center rounded-md px-1 ${
        isOver ? "text-text-faint" : remaining < 60_000 ? "text-rose" : "text-text"
      } ${extensions > 0 && !isOver ? "animate-snipe" : ""} ${className}`}
    >
      {isOver ? "ENDED" : formatCountdown(remaining)}
    </span>
  );
}
