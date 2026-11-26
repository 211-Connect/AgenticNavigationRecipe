'use client';

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

/**
 * Which service the person is pointing at, shared by the list and the map: hovering a row
 * lifts its pin, and hovering or opening a pin lifts its row. Ids are location ids.
 */
type Highlight = { id: string | null; setId: (id: string | null) => void };

const Context = createContext<Highlight>({ id: null, setId: () => {} });

export function HighlightProvider({ children }: { children: ReactNode }) {
  const [id, setId] = useState<string | null>(null);
  const value = useMemo(() => ({ id, setId }), [id]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const useHighlight = () => useContext(Context);

/** Bring a service's row into view, from the map. */
export function revealRow(id: string) {
  const row = document.querySelector<HTMLElement>(`[data-testid="result"][data-location-ids~="${CSS.escape(id)}"]`);
  row?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
