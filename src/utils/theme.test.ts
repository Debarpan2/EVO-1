import test from "node:test";
import assert from "node:assert/strict";
import {
  THEME_META_COLOR,
  THEME_STORAGE_KEY,
  applyThemeToDocument,
  isValidThemeMode,
  resolveInitialTheme,
  saveThemePreference,
  toggleThemeValue,
  type ThemeDocumentLike,
  type ThemeStorageLike,
} from "./theme";

function createMemoryStorage(initial: Record<string, string> = {}): ThemeStorageLike {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
  };
}

function createFakeDocument(): {
  doc: ThemeDocumentLike;
  classes: Set<string>;
  metaContent: string | null;
} {
  const classes = new Set<string>();
  let metaContent: string | null = null;
  const dataset: Record<string, string | undefined> = {};

  const doc: ThemeDocumentLike = {
    documentElement: {
      classList: {
        add: (token) => {
          classes.add(token);
        },
        remove: (token) => {
          classes.delete(token);
        },
      },
      style: {},
      dataset,
    },
    querySelector: (selector) => {
      if (selector === 'meta[name="theme-color"]') {
        return {
          setAttribute: (_name, value) => {
            metaContent = value;
          },
        };
      }
      return null;
    },
  };

  return {
    doc,
    classes,
    get metaContent() {
      return metaContent;
    },
  } as unknown as {
    doc: ThemeDocumentLike;
    classes: Set<string>;
    metaContent: string | null;
  };
}

test("isValidThemeMode accepts only light and dark", () => {
  assert.equal(isValidThemeMode("light"), true);
  assert.equal(isValidThemeMode("dark"), true);
  assert.equal(isValidThemeMode("system"), false);
  assert.equal(isValidThemeMode(null), false);
});

test("resolveInitialTheme prefers stored preference over OS preference", () => {
  const darkStored = createMemoryStorage({ [THEME_STORAGE_KEY]: "dark" });
  assert.equal(resolveInitialTheme(darkStored, false), "dark");

  const lightStored = createMemoryStorage({ [THEME_STORAGE_KEY]: "light" });
  assert.equal(resolveInitialTheme(lightStored, true), "light");
});

test("resolveInitialTheme falls back to system prefersDark when storage is empty or invalid", () => {
  const empty = createMemoryStorage();
  assert.equal(resolveInitialTheme(empty, false), "light");
  assert.equal(resolveInitialTheme(empty, true), "dark");

  const invalid = createMemoryStorage({ [THEME_STORAGE_KEY]: "neon" });
  assert.equal(resolveInitialTheme(invalid, true), "dark");
  assert.equal(resolveInitialTheme(null, false), "light");
});

test("saveThemePreference persists mode cleanly and ignores storage errors", () => {
  const storage = createMemoryStorage();
  saveThemePreference(storage, "dark");
  assert.equal(storage.getItem(THEME_STORAGE_KEY), "dark");

  const brokenStorage: ThemeStorageLike = {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("quota");
    },
  };
  assert.doesNotThrow(() => saveThemePreference(brokenStorage, "dark"));
  assert.equal(resolveInitialTheme(brokenStorage, true), "dark");
});

test("toggleThemeValue flips between light and dark", () => {
  assert.equal(toggleThemeValue("light"), "dark");
  assert.equal(toggleThemeValue("dark"), "light");
});

test("applyThemeToDocument synchronizes html.dark class, colorScheme, dataset, and theme-color meta", () => {
  const fake = createFakeDocument();

  applyThemeToDocument(fake.doc, "dark");
  assert.equal(fake.classes.has("dark"), true);
  assert.equal(fake.doc.documentElement.style.colorScheme, "dark");
  assert.equal(fake.doc.documentElement.dataset?.theme, "dark");
  assert.equal(fake.metaContent, THEME_META_COLOR.dark);

  applyThemeToDocument(fake.doc, "light");
  assert.equal(fake.classes.has("dark"), false);
  assert.equal(fake.doc.documentElement.style.colorScheme, "light");
  assert.equal(fake.doc.documentElement.dataset?.theme, "light");
  assert.equal(fake.metaContent, THEME_META_COLOR.light);
});
