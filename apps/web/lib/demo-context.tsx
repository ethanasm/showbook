"use client";

import { createContext, useContext, type ReactNode } from "react";

const DemoContext = createContext(false);

export function DemoProvider({
  isDemo,
  children,
}: {
  isDemo: boolean;
  children: ReactNode;
}) {
  return <DemoContext.Provider value={isDemo}>{children}</DemoContext.Provider>;
}

/** True when the current app session is the public read-only demo account. */
export function useIsDemo(): boolean {
  return useContext(DemoContext);
}
