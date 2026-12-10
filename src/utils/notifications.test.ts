import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_VISIBLE_TOASTS,
  createToastRecord,
  dismissToastById,
  enqueueToast,
  resolveToastDuration,
} from "./notifications";

test("resolveToastDuration gives errors and warnings longer visibility than standard info/success", () => {
  assert.equal(resolveToastDuration({ type: "success", title: "Done" }), 4500);
  assert.equal(resolveToastDuration({ type: "warning", title: "Offline" }), 5200);
  assert.equal(resolveToastDuration({ type: "error", title: "Failed" }), 6000);
  assert.equal(
    resolveToastDuration({ type: "info", title: "Custom", durationMs: 2500 }),
    2500
  );
});

test("enqueueToast caps stack to MAX_VISIBLE_TOASTS and keeps newest first", () => {
  let stack = [] as ReturnType<typeof createToastRecord>[];
  for (let i = 1; i <= 5; i += 1) {
    stack = enqueueToast(
      stack,
      createToastRecord({ type: "info", title: `Notice ${i}` }, i, 1000 + i)
    );
  }
  assert.equal(stack.length, MAX_VISIBLE_TOASTS);
  assert.deepEqual(
    stack.map((t) => t.title),
    ["Notice 5", "Notice 4", "Notice 3"]
  );
});

test("enqueueToast deduplicates identical active toast and refreshes position", () => {
  const t1 = createToastRecord({ type: "error", title: "Bad file", message: "Too big" }, 1);
  const t2 = createToastRecord({ type: "info", title: "Reset" }, 2);
  const t3 = createToastRecord({ type: "error", title: "Bad file", message: "Too big" }, 3);

  const stack = enqueueToast(enqueueToast([t1], t2), t3);
  assert.equal(stack.length, 2);
  assert.equal(stack[0].id, 3);
  assert.equal(stack[1].id, 2);
});

test("dismissToastById removes matching notification without mutating input", () => {
  const t1 = createToastRecord({ type: "success", title: "One" }, 10);
  const t2 = createToastRecord({ type: "info", title: "Two" }, 20);
  const next = dismissToastById([t1, t2], 10);
  assert.equal(next.length, 1);
  assert.equal(next[0].id, 20);
});
