import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createPresentationScrollLock,
  shouldAllowWheelScrollInCard,
  shouldBlockScrollKey,
} from "./presentationLock.ts";

describe("presentationLock — complete scroll lock & restoration", () => {
  it("allows internal card wheel scrolling only within card scroll bounds (no scroll chaining)", () => {
    const noOverflow = { scrollTop: 0, scrollHeight: 300, clientHeight: 300 };
    assert.equal(shouldAllowWheelScrollInCard(noOverflow, 40), false);
    assert.equal(shouldAllowWheelScrollInCard(noOverflow, -40), false);

    const atTop = { scrollTop: 0, scrollHeight: 520, clientHeight: 300 };
    assert.equal(shouldAllowWheelScrollInCard(atTop, 40), true, "can scroll down from top");
    assert.equal(shouldAllowWheelScrollInCard(atTop, -40), false, "blocks overscroll up at top");

    const inMiddle = { scrollTop: 100, scrollHeight: 520, clientHeight: 300 };
    assert.equal(shouldAllowWheelScrollInCard(inMiddle, 40), true);
    assert.equal(shouldAllowWheelScrollInCard(inMiddle, -40), true);

    const atBottom = { scrollTop: 220, scrollHeight: 520, clientHeight: 300 };
    assert.equal(shouldAllowWheelScrollInCard(atBottom, 40), false, "blocks scroll chaining at bottom");
    assert.equal(shouldAllowWheelScrollInCard(atBottom, -40), true, "can scroll up from bottom");
  });

  it("blocks background page scroll keys without breaking buttons, sliders, forms, or bbox arrow nav", () => {
    for (const key of ["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown"]) {
      assert.equal(
        shouldBlockScrollKey({
          key,
          targetIsEditable: false,
          targetIsActivatableControl: false,
          targetIsSlider: false,
          targetIsBbox: false,
          targetInsideCardScroll: false,
          cardHasOverflow: false,
        }),
        true,
        `expected ${key} to be blocked on background`
      );
    }

    // Spacebar blocks page scroll on non-controls, but still activates focused buttons
    assert.equal(
      shouldBlockScrollKey({
        key: " ",
        targetIsEditable: false,
        targetIsActivatableControl: false,
        targetIsSlider: false,
        targetIsBbox: false,
        targetInsideCardScroll: false,
        cardHasOverflow: false,
      }),
      true
    );
    assert.equal(
      shouldBlockScrollKey({
        key: " ",
        targetIsEditable: false,
        targetIsActivatableControl: true,
        targetIsSlider: false,
        targetIsBbox: false,
        targetInsideCardScroll: false,
        cardHasOverflow: false,
      }),
      false
    );

    // Arrow keys inside bounding boxes and range sliders stay free
    assert.equal(
      shouldBlockScrollKey({
        key: "ArrowDown",
        targetIsEditable: false,
        targetIsActivatableControl: false,
        targetIsSlider: false,
        targetIsBbox: true,
        targetInsideCardScroll: false,
        cardHasOverflow: false,
      }),
      false
    );
    assert.equal(
      shouldBlockScrollKey({
        key: "ArrowUp",
        targetIsEditable: false,
        targetIsActivatableControl: false,
        targetIsSlider: true,
        targetIsBbox: false,
        targetInsideCardScroll: false,
        cardHasOverflow: false,
      }),
      false
    );

    // Overflowing presentation card allows internal arrow/Page keys when focused inside card
    assert.equal(
      shouldBlockScrollKey({
        key: "PageDown",
        targetIsEditable: false,
        targetIsActivatableControl: false,
        targetIsSlider: false,
        targetIsBbox: false,
        targetInsideCardScroll: true,
        cardHasOverflow: true,
      }),
      false
    );
  });

  it("saves initial scroll & overscroll settings, blocks wheel outside card, allows programmatic scrolls, and restores on destroy", () => {
    class MockHTMLElement extends EventTarget {
      scrollTop = 0;
      scrollLeft = 0;
      scrollHeight = 100;
      clientHeight = 100;
      scrollWidth = 100;
      clientWidth = 100;
      isConnected = true;
      tagName = "DIV";
      style = { overscrollBehavior: "", scrollBehavior: "" };
      private childrenList: MockHTMLElement[] = [];

      constructor(opts?: {
        scrollTop?: number;
        scrollHeight?: number;
        clientHeight?: number;
        overscrollBehavior?: string;
        scrollBehavior?: string;
      }) {
        super();
        if (opts?.scrollTop !== undefined) this.scrollTop = opts.scrollTop;
        if (opts?.scrollHeight !== undefined) this.scrollHeight = opts.scrollHeight;
        if (opts?.clientHeight !== undefined) this.clientHeight = opts.clientHeight;
        if (opts?.overscrollBehavior !== undefined) this.style.overscrollBehavior = opts.overscrollBehavior;
        if (opts?.scrollBehavior !== undefined) this.style.scrollBehavior = opts.scrollBehavior;
      }

      contains(other: unknown): boolean {
        if (other === this) return true;
        return this.childrenList.some((c) => c.contains(other));
      }
      closest(): null {
        return null;
      }
      getAttribute(): null {
        return null;
      }
    }

    const htmlEl = new MockHTMLElement({ overscrollBehavior: "auto", scrollBehavior: "smooth" });
    const bodyEl = new MockHTMLElement({ overscrollBehavior: "contain", scrollBehavior: "auto" });
    const containerEl = new MockHTMLElement({ scrollTop: 180, scrollHeight: 900, clientHeight: 300 });
    const cardScrollEl = new MockHTMLElement({ scrollTop: 20, scrollHeight: 500, clientHeight: 250 });

    const listeners = new Map<string, Set<EventListener>>();
    const mockWindow = {
      scrollX: 0,
      scrollY: 240,
      scrollTo(opts: { left?: number; top?: number }) {
        if (typeof opts.left === "number") mockWindow.scrollX = opts.left;
        if (typeof opts.top === "number") mockWindow.scrollY = opts.top;
      },
      addEventListener(type: string, fn: EventListener) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: EventListener) {
        listeners.get(type)?.delete(fn);
      },
      getComputedStyle() {
        return { overflowY: "auto", overflowX: "hidden" };
      },
    };

    const mockDocument = {
      documentElement: htmlEl,
      body: bodyEl,
      querySelectorAll() {
        return [containerEl];
      },
    };

    const prevWindow = (globalThis as { window?: unknown }).window;
    const prevDocument = (globalThis as { document?: unknown }).document;
    const prevElement = (globalThis as { Element?: unknown }).Element;
    const prevHTMLElement = (globalThis as { HTMLElement?: unknown }).HTMLElement;

    (globalThis as { window?: unknown }).window = mockWindow;
    (globalThis as { document?: unknown }).document = mockDocument;
    (globalThis as { Element?: unknown }).Element = MockHTMLElement;
    (globalThis as { HTMLElement?: unknown }).HTMLElement = MockHTMLElement;

    try {
      const controller = createPresentationScrollLock({
        getCardScrollEl: () => cardScrollEl as unknown as HTMLElement,
        isLockActive: () => true,
      });

      assert.deepEqual(controller.getInitialScroll(), { x: 0, y: 240 });
      assert.equal(htmlEl.style.overscrollBehavior, "none");
      assert.equal(bodyEl.style.overscrollBehavior, "none");

      // Wheel outside card must call preventDefault()
      let preventedOutside = false;
      for (const fn of listeners.get("wheel") ?? []) {
        fn({
          target: containerEl,
          deltaY: 50,
          deltaX: 0,
          preventDefault() {
            preventedOutside = true;
          },
        } as unknown as Event);
      }
      assert.equal(preventedOutside, true);

      // Wheel inside overflowing card must NOT be prevented
      let preventedInsideCard = false;
      for (const fn of listeners.get("wheel") ?? []) {
        fn({
          target: cardScrollEl,
          deltaY: 40,
          deltaX: 0,
          preventDefault() {
            preventedInsideCard = true;
          },
        } as unknown as Event);
      }
      assert.equal(preventedInsideCard, false);

      // Programmatic scroll window lets presentation step transition move scroll freely, then locks at new pos
      controller.beginProgrammaticScroll();
      mockWindow.scrollY = 620;
      containerEl.scrollTop = 410;
      for (const fn of listeners.get("scroll") ?? []) {
        fn({ target: mockDocument } as unknown as Event);
        fn({ target: containerEl } as unknown as Event);
      }
      assert.equal(mockWindow.scrollY, 620);
      assert.equal(containerEl.scrollTop, 410);
      controller.endProgrammaticScroll();

      // Manual scroll after programmatic window closes snaps back to 620 / 410
      mockWindow.scrollY = 780;
      containerEl.scrollTop = 500;
      for (const fn of listeners.get("scroll") ?? []) {
        fn({ target: mockDocument } as unknown as Event);
        fn({ target: containerEl } as unknown as Event);
      }
      assert.equal(mockWindow.scrollY, 620);
      assert.equal(containerEl.scrollTop, 410);

      // Destroy with restoreInitialScroll restores initial window & container offsets + CSS styles
      controller.destroy({ restoreInitialScroll: true });
      assert.equal(mockWindow.scrollY, 240);
      assert.equal(containerEl.scrollTop, 180);
      assert.equal(htmlEl.style.overscrollBehavior, "auto");
      assert.equal(htmlEl.style.scrollBehavior, "smooth");
      assert.equal(bodyEl.style.overscrollBehavior, "contain");
      assert.equal(bodyEl.style.scrollBehavior, "auto");
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
      (globalThis as { document?: unknown }).document = prevDocument;
      (globalThis as { Element?: unknown }).Element = prevElement;
      (globalThis as { HTMLElement?: unknown }).HTMLElement = prevHTMLElement;
    }
  });
});
