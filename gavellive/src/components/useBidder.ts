"use client";

import { useSyncExternalStore } from "react";

/**
 * The bidder this tab is acting as. Kept in sessionStorage, which is per tab,
 * so two tabs can bid against each other as different people.
 */
export interface Bidder {
  id: string;
  name: string;
}

const KEY = "gavellive:bidder";
const EVENT = "gavellive:bidder-change";

// getSnapshot must return a stable reference, so cache the parsed value.
let cachedRaw: string | null = null;
let cached: Bidder | null = null;

function getSnapshot(): Bidder | null {
  let raw: string | null = null;
  try {
    raw = sessionStorage.getItem(KEY);
    if (raw !== cachedRaw) cached = raw ? (JSON.parse(raw) as Bidder) : null;
  } catch {
    cached = null;
  }
  cachedRaw = raw;
  return cached;
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(EVENT, onChange);
  return () => window.removeEventListener(EVENT, onChange);
}

export function setBidder(b: Bidder) {
  sessionStorage.setItem(KEY, JSON.stringify(b));
  window.dispatchEvent(new Event(EVENT));
}

export function useBidder(): Bidder | null {
  return useSyncExternalStore(subscribe, getSnapshot, () => null);
}
