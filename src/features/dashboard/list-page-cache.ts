"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

export async function fetchListPage<T>(url: string, scope: string): Promise<T> {
  const response = await fetch(url, {
    cache: "no-store", headers: { "x-list-scope": encodeURIComponent(scope) },
  });
  if (response.redirected || response.status === 401 || response.status === 403) {
    // Re-enter through the authenticated server page if the session changed.
    window.location.reload();
    throw new Error("List access changed.");
  }
  if (!response.ok) throw new Error("Couldn’t load members.");
  return response.json();
}

type Entry<T> = { revision: number; value?: T; pending?: Promise<void>; failed?: boolean };

// Entries live only in this tab. Callers include the authenticated scope and all
// query parameters in the key. A failed refresh retains the last usable rows.
export function listPageStore<T>(load: (key: string) => Promise<T>) {
  const entries = new Map<string, Entry<T>>();
  const listeners = new Set<() => void>();
  function publish(key: string, entry: Entry<T>) {
    entries.delete(key);
    entries.set(key, entry);
    if (entries.size > 100) entries.delete(entries.keys().next().value!);
    listeners.forEach(listener => listener());
  }
  function read(key: string, revision: number) {
    const old = entries.get(key);
    if (old && old.revision >= revision && !old.failed) return old.pending;
    const entry: Entry<T> = { revision, value: old?.value };
    entry.pending = load(key).then(value => {
      if (entries.get(key) === entry) publish(key, { revision, value });
    }, () => {
      if (entries.get(key) === entry) publish(key, { revision, value: old?.value, failed: true });
    });
    publish(key, entry);
    return entry.pending;
  }
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };
  return { subscribe, read, get: (key: string) => entries.get(key) };
}

export function createListPageCache<T>(load: (key: string) => Promise<T>) {
  const store = listPageStore(load);
  return function usePage(key: string, revision: number | undefined) {
    const snapshot = useCallback(() => store.get(key), [key]);
    const entry = useSyncExternalStore(store.subscribe, snapshot, () => undefined);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => { if (revision !== undefined) void store.read(key, revision); }, [key, revision, attempt]);
    return { data: entry?.value, failed: entry?.failed, retry: () => setAttempt(n => n + 1) };
  };
}
