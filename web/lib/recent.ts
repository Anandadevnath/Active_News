// The reader's last searches, kept in this browser. Storage may be blocked: then there are none.
const STORAGE_KEY = "active-news:recent";
const MAX = 8;

export function recentSearches(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((s): s is string => typeof s === "string").slice(0, MAX) : [];
  } catch {
    return [];
  }
}

export function addRecentSearch(query: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([query, ...recentSearches().filter((s) => s !== query)].slice(0, MAX)));
  } catch {
    // storage blocked: nothing to remember
  }
}

export function clearRecentSearches(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // storage blocked: nothing was saved
  }
}
