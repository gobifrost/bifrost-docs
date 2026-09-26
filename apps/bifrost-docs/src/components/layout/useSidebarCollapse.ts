import { useEffect, useState } from "react";

const STORAGE_KEY = "bifrost-docs-sidebar-collapsed";

function readStored(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function useSidebarCollapse() {
  const [isCollapsed, setIsCollapsed] = useState(readStored);
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, isCollapsed ? "1" : "0");
    } catch {
      /* persistence is best-effort */
    }
  }, [isCollapsed]);
  return { isCollapsed, toggle: () => setIsCollapsed((value) => !value) };
}
