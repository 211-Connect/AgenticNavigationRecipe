'use client';

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

type View = { viewed: string | null; view: (code: string | null) => void };
const Context = createContext<View>({ viewed: null, view: () => {} });

/** The need the person is looking at. Null follows the agent's active need. */
export function ViewProvider({ children }: { children: ReactNode }) {
  const [viewed, view] = useState<string | null>(null);
  const value = useMemo(() => ({ viewed, view }), [viewed]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const useView = () => useContext(Context);
