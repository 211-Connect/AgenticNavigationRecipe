'use client';

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

/**
 * Which service the person is pointing at, and which one they opened, shared by the list
 * and the map: hovering a row lifts its pin, opening a pin opens its row. Ids are location
 * ids; `selected` is the row's service key.
 */
type Highlight = {
  id: string | null;
  setId: (id: string | null) => void;
  selected: string | null;
  select: (id: string | null) => void;
};

const Context = createContext<Highlight>({ id: null, setId: () => {}, selected: null, select: () => {} });

export function HighlightProvider({ children }: { children: ReactNode }) {
  const [id, setId] = useState<string | null>(null);
  const [selected, select] = useState<string | null>(null);
  const value = useMemo(() => ({ id, setId, selected, select }), [id, selected]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const useHighlight = () => useContext(Context);

/** Bring a service's row into view, from the map. */
export function revealRow(id: string) {
  const row = document.querySelector<HTMLElement>(`[data-testid="result"][data-location-ids~="${CSS.escape(id)}"]`);
  row?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
