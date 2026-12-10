import test from "node:test";
import assert from "node:assert/strict";
import { enqueueOnnxWasmTask } from "./onnxWasmMutex";

test("enqueueOnnxWasmTask serializes concurrent tasks strictly in FIFO order", async () => {
  const trace: string[] = [];

  const t1 = enqueueOnnxWasmTask(async () => {
    trace.push("start-1");
    await new Promise((r) => setTimeout(r, 20));
    trace.push("end-1");
    return "one";
  });

  const t2 = enqueueOnnxWasmTask(async () => {
    trace.push("start-2");
    await new Promise((r) => setTimeout(r, 5));
    trace.push("end-2");
    return "two";
  });

  const t3 = enqueueOnnxWasmTask(async () => {
    trace.push("start-3");
    trace.push("end-3");
    return "three";
  });

  const results = await Promise.all([t1, t2, t3]);
  assert.deepEqual(results, ["one", "two", "three"]);
  assert.deepEqual(trace, [
    "start-1",
    "end-1",
    "start-2",
    "end-2",
    "start-3",
    "end-3",
  ]);
});

test("enqueueOnnxWasmTask continues draining queue after a rejected task", async () => {
  const failing = enqueueOnnxWasmTask(async () => {
    throw new Error("boom");
  });

  const recovering = enqueueOnnxWasmTask(async () => "recovered");

  await assert.rejects(failing, /boom/);
  assert.equal(await recovering, "recovered");
});
