export type ThemeMode = "light" | "dark";

export const THEME_STORAGE_KEY = "ecosort_theme_v1";

export interface ThemeStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ThemeDocumentLike {
  documentElement: {
    classList: {
      add(token: string): void;
      remove(token: string): void;
    };
    style: {
      colorScheme?: string;
    };
    dataset?: Record<string, string | undefined>;
  };
  querySelector?: (selector: string) => { setAttribute(name: string, value: string): void } | null;
}

export const THEME_META_COLOR: Record<ThemeMode, string> = {
  light: "#F6F7F4",
  dark: "#081711",
};

export function isValidThemeMode(value: unknown): value is ThemeMode {
  return value === "light" || value === "dark";
}

export function resolveInitialTheme(
  storage: Pick<ThemeStorageLike, "getItem"> | null | undefined,
  prefersDark = false
): ThemeMode {
  if (storage) {
    try {
      const saved = storage.getItem(THEME_STORAGE_KEY);
      if (isValidThemeMode(saved)) {
        return saved;
      }
    } catch {
      // Ignore storage access errors (e.g. restricted private contexts)
    }
  }
  return prefersDark ? "dark" : "light";
}

export function saveThemePreference(
  storage: Pick<ThemeStorageLike, "setItem"> | null | undefined,
  theme: ThemeMode
): void {
  if (!storage) return;
  try {
    storage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore quota or restricted storage failures
  }
}

export function toggleThemeValue(current: ThemeMode): ThemeMode {
  return current === "dark" ? "light" : "dark";
}

export function applyThemeToDocument(
  doc: ThemeDocumentLike | null | undefined,
  theme: ThemeMode
): void {
  if (!doc) return;
  const root = doc.documentElement;
  if (theme === "dark") {
    root.classList.add("dark");
  } else {
    root.classList.remove("dark");
  }
  root.style.colorScheme = theme;
  if (root.dataset) {
    root.dataset.theme = theme;
  }
  const metaTheme = doc.querySelector?.('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute("content", THEME_META_COLOR[theme]);
  }
}
