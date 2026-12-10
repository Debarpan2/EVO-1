import test from "node:test";
import assert from "node:assert/strict";
import {
  DUAL_YOLO_NMS_IOU_THRESHOLD,
  WASTE_YOLO_V2_CLASS_ENTRIES,
  WASTE_YOLO_V2_INPUT_SIZE,
  applyClassAwareNms,
  combineYoloAndSegmentationObjects,
  computeLetterboxTransform,
  decodeBase64ToUint8Array,
  decodeYoloV8Output0,
  isLikelyOnnxBinary,
  mapYoloClassIndexToCategory,
  mergeDualYoloDetections,
  rgbaToYoloChwFloat32,
  type RawYoloBoxDetection,
} from "./dualYoloEnsemble";

test("decodeBase64ToUint8Array decodes valid Base64 with whitespace and rejects HTML fallbacks", () => {
  const sampleBytes = new Uint8Array(96);
  for (let i = 0; i < sampleBytes.length; i++) {
    sampleBytes[i] = (i * 7 + 8) & 0xff; // First byte = 0x08 (standard ONNX protobuf varint tag)
  }
  const b64 = Buffer.from(sampleBytes).toString("base64");
  const wrapped = `${b64.slice(0, 40)}\n  ${b64.slice(40)}\r\n`;

  const decoded = decodeBase64ToUint8Array(wrapped);
  assert.equal(decoded.byteLength, sampleBytes.byteLength);
  assert.deepEqual(Array.from(decoded), Array.from(sampleBytes));

  assert.throws(
    () => decodeBase64ToUint8Array("<!DOCTYPE html><html><body>SPA Fallback</body></html>"),
    /HTML\/JSON fallback/
  );
  assert.throws(
    () => decodeBase64ToUint8Array("QUJD!@#$QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo="),
    /not valid Base64/
  );
  assert.equal(isLikelyOnnxBinary(new Uint8Array(Buffer.from("<html>not onnx</html>"))), false);

  // Also test multi-line payload without trailing padding mismatch (multiple of 4)
  const larger = new Uint8Array(300);
  for (let i = 0; i < larger.length; i++) larger[i] = (i * 13 + 8) & 0xff;
  const largerB64 = Buffer.from(larger).toString("base64");
  const chunked = largerB64.match(/.{1,64}/g)!.join("\r\n");
  const decodedLarger = decodeBase64ToUint8Array(chunked);
  assert.deepEqual(Array.from(decodedLarger), Array.from(larger));
});

test("maps all 9 waste_yolo_v2 classes cleanly to the exact 8 EcoSort waste categories", () => {
  assert.equal(WASTE_YOLO_V2_CLASS_ENTRIES.length, 9);
  const mappedCategories = new Set(
    WASTE_YOLO_V2_CLASS_ENTRIES.map((_, idx) => mapYoloClassIndexToCategory("v2", idx).category)
  );
  assert.deepEqual(
    [...mappedCategories].sort(),
    ["Cardboard", "Glass", "Metal", "Organic", "Other", "Paper", "Plastic", "Textile"]
  );
  // Food Organics (1) and Vegetation (8) both map to Organic
  assert.equal(mapYoloClassIndexToCategory("v2", 1).category, "Organic");
  assert.equal(mapYoloClassIndexToCategory("v2", 8).category, "Organic");
});

test("decodeYoloV8Output0 decodes [1, 13, N] 256x256 9-class output0 tensor and un-letterboxes accurately", () => {
  // 800x400 landscape image letterboxed into 256x256 -> scale=0.32, resized=256x128, padX=0, padY=64
  const letterbox = computeLetterboxTransform(800, 400, WASTE_YOLO_V2_INPUT_SIZE);
  assert.equal(letterbox.resizedWidth, 256);
  assert.equal(letterbox.resizedHeight, 128);
  assert.equal(letterbox.padX, 0);
  assert.equal(letterbox.padY, 64);

  // Build synthetic [1, 13, 3] channel-first output0 (4 coords + 9 classes, 3 anchors)
  const numChannels = 13;
  const numAnchors = 3;
  const tensor = new Float32Array(numChannels * numAnchors);

  // Anchor 0: Plastic (class 6) centered at (128, 128) with size (64, 64) in 256x256 letterbox
  // Un-letterboxed in 800x400: x in [300..500] (375..625), y in [100..300] (250..750)
  tensor[0 * numAnchors + 0] = 128; // cx
  tensor[1 * numAnchors + 0] = 128; // cy
  tensor[2 * numAnchors + 0] = 64; // w
  tensor[3 * numAnchors + 0] = 64; // h
  tensor[(4 + 6) * numAnchors + 0] = 0.88; // Plastic

  // Anchor 1: below threshold noise (0.12) -> must be filtered out
  tensor[0 * numAnchors + 1] = 50;
  tensor[1 * numAnchors + 1] = 100;
  tensor[2 * numAnchors + 1] = 30;
  tensor[3 * numAnchors + 1] = 30;
  tensor[(4 + 3) * numAnchors + 1] = 0.12;

  // Anchor 2: Metal (class 3) at top-left quadrant
  tensor[0 * numAnchors + 2] = 64;
  tensor[1 * numAnchors + 2] = 96;
  tensor[2 * numAnchors + 2] = 40;
  tensor[3 * numAnchors + 2] = 32;
  tensor[(4 + 3) * numAnchors + 2] = 0.74;

  const decoded = decodeYoloV8Output0(tensor, [1, 13, 3], {
    origin: "v2",
    letterbox,
    expectedNumClasses: 9,
    confidenceThreshold: 0.25,
  });

  assert.equal(decoded.length, 2);
  assert.equal(decoded[0].category, "Plastic");
  assert.deepEqual(decoded[0].box2d, [250, 375, 750, 625]);
  assert.equal(decoded[1].category, "Metal");
  assert.equal(decoded[1].confidence, 0.74);
});

test("applyClassAwareNms suppresses same-class IoU >= 0.45 while preserving different-class overlaps", () => {
  const candidates: RawYoloBoxDetection[] = [
    {
      origin: "dwsg",
      classIndex: 2,
      rawLabel: "Plastic",
      category: "Plastic",
      confidence: 0.91,
      box2d: [100, 100, 400, 400],
    },
    {
      origin: "v2",
      classIndex: 6,
      rawLabel: "Plastic",
      category: "Plastic",
      confidence: 0.78,
      // Heavy overlap with box 0 (IoU > 0.45) and SAME category -> suppressed
      box2d: [110, 110, 395, 395],
    },
    {
      origin: "v2",
      classIndex: 3,
      rawLabel: "Metal",
      category: "Metal",
      confidence: 0.82,
      // Identical box coordinates, DIFFERENT category -> MUST be preserved by class-aware NMS
      box2d: [100, 100, 400, 400],
    },
  ];

  const kept = applyClassAwareNms(candidates, DUAL_YOLO_NMS_IOU_THRESHOLD);
  assert.equal(kept.length, 2);
  assert.equal(kept[0].category, "Plastic");
  assert.equal(kept[0].confidence, 0.91);
  assert.equal(kept[1].category, "Metal");
  assert.equal(kept[1].confidence, 0.82);
});

test("mergeDualYoloDetections ensembles both models and degrades cleanly to DWSG-only fallback", () => {
  const dwsg: RawYoloBoxDetection[] = [
    {
      origin: "dwsg",
      classIndex: 0,
      rawLabel: "Cardboard",
      category: "Cardboard",
      confidence: 0.86,
      box2d: [100, 100, 450, 450],
    },
  ];
  const v2: RawYoloBoxDetection[] = [
    {
      origin: "v2",
      classIndex: 0,
      rawLabel: "Cardboard",
      category: "Cardboard",
      confidence: 0.80,
      box2d: [105, 105, 445, 445], // corroborates dwsg Cardboard box
    },
    {
      origin: "v2",
      classIndex: 2,
      rawLabel: "Glass",
      category: "Glass",
      confidence: 0.84,
      box2d: [500, 550, 880, 820], // unique v2 detection
    },
  ];

  const ensembled = mergeDualYoloDetections(dwsg, v2, 1000, 1000, 0.45);
  assert.equal(ensembled.length, 2);
  assert.equal(ensembled[0].category, "Cardboard");
  assert.equal(ensembled[0].detectionSource, "yolo-ensemble");
  assert.equal(ensembled[0].confidence, 0.89); // +0.03 corroboration boost
  assert.equal(ensembled[1].category, "Glass");
  assert.equal(ensembled[1].detectionSource, "yolo-v2");

  // Graceful fallback when Model 2 is absent/empty
  const fallbackOnly = mergeDualYoloDetections(dwsg, [], 1000, 1000, 0.45);
  assert.equal(fallbackOnly.length, 1);
  assert.equal(fallbackOnly[0].detectionSource, "yolo-dwsg");
  assert.equal(fallbackOnly[0].confidence, 0.86);

  // Combining YOLO with TinyUNet segmentation preserves non-overlapping TinyUNet regions
  const mergedWithSeg = combineYoloAndSegmentationObjects(fallbackOnly, [
    {
      ...fallbackOnly[0],
      objectId: "OBJ-01",
      detectionSource: "onnx-local",
      box2d: [102, 102, 448, 448], // same class + high IoU -> superseded by YOLO box
    },
    {
      ...fallbackOnly[0],
      objectId: "OBJ-02",
      category: "Organic",
      detectedClass: "Organic",
      detectionSource: "onnx-local",
      box2d: [600, 100, 900, 400], // distinct region -> preserved
    },
  ]);
  assert.equal(mergedWithSeg.length, 2);
  assert.equal(mergedWithSeg[0].detectionSource, "yolo-dwsg");
  assert.equal(mergedWithSeg[1].category, "Organic");
});

test("rgbaToYoloChwFloat32 packs CHW planes normalized to [0, 1]", () => {
  const rgba = new Uint8ClampedArray([
    255, 0, 128, 255, // pixel 0
    0, 255, 0, 255, // pixel 1
    0, 0, 255, 255, // pixel 2
    128, 128, 128, 255, // pixel 3
  ]);
  const chw = rgbaToYoloChwFloat32(rgba, 2);
  assert.equal(chw.length, 12);
  assert.equal(chw[0], 1); // R0
  assert.equal(chw[4 + 1], 1); // G1
  assert.equal(chw[8 + 2], 1); // B2
});
