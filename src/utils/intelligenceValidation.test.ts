import test from "node:test";
import assert from "node:assert/strict";
import {
  ACTIVE_YOLO_MODEL_VERSION,
  EVO_YOLO_CLASS_CATALOG,
  box2dToNormalizedXywh,
  buildInitialAdminAnnotations,
  buildUltralyticsYoloExportBundle,
  evaluateModelPromotionEligibility,
  formatYoloLabelLine,
  isEligibleForYoloTrainingExample,
  normalizeConfidenceScore,
  normalizedXywhToBox2d,
  pixelCornersToNormalizedXywh,
  resolveEvoYoloClass,
  resolveFeedbackSourceComponent,
  summarizeVerifiedDataset,
  validateAndBuildAdminReviewRpcInput,
  validateAndBuildFeedbackPayload,
  validateNormalizedXywhBox,
} from "./intelligenceValidation";
import { buildZipArchive } from "./zipBuilder";
import {
  EVO_ANNOTATION_FORMAT,
  TRAINING_CONSENT_VERSION,
  type AiEvaluationRunRecord,
  type AiModelVersionRecord,
  type AiTrainingExampleRecord,
} from "../types/intelligence";

test("Coordinate normalization converts 0..1000 box2d <-> evo-normalized-xywh-v1 cleanly", () => {
  const xywh = box2dToNormalizedXywh([200, 100, 600, 500]);
  assert.ok(xywh);
  assert.equal(xywh.x_center, 0.3);
  assert.equal(xywh.y_center, 0.4);
  assert.equal(xywh.width, 0.4);
  assert.equal(xywh.height, 0.4);

  const roundTrip = normalizedXywhToBox2d(xywh);
  assert.deepEqual(roundTrip, [200, 100, 600, 500]);

  const fromPixels = pixelCornersToNormalizedXywh(100, 50, 300, 250, 1000, 500);
  assert.ok(fromPixels);
  assert.equal(fromPixels.x_center, 0.2);
  assert.equal(fromPixels.y_center, 0.3);
  assert.equal(fromPixels.width, 0.2);
  assert.equal(fromPixels.height, 0.4);
});

test("validateNormalizedXywhBox rejects out-of-bounds and degenerate boxes", () => {
  assert.equal(
    validateNormalizedXywhBox({ x_center: 0.95, y_center: 0.5, width: 0.5, height: 0.2 }).ok,
    false
  );
  assert.equal(
    validateNormalizedXywhBox({ x_center: 0.5, y_center: 0.5, width: 0.001, height: 0.2 }).ok,
    false
  );
  assert.equal(
    validateNormalizedXywhBox({ x_center: -0.1, y_center: 0.5, width: 0.2, height: 0.2 }).ok,
    false
  );
  const valid = validateNormalizedXywhBox({ x_center: 0.5, y_center: 0.5, width: 0.3, height: 0.4 });
  assert.equal(valid.ok, true);
});

test("Confidence normalization maps 0..1 and 0..100 cleanly and rejects invalid values", () => {
  assert.equal(normalizeConfidenceScore(0.842), 0.842);
  assert.equal(normalizeConfidenceScore(84.2), 0.842);
  assert.equal(normalizeConfidenceScore(-0.1), null);
  assert.equal(normalizeConfidenceScore(150), null);
  assert.equal(normalizeConfidenceScore(NaN), null);
});

test("User feedback validation enforces consent defaults, bbox rules, and all 5 feedback types", () => {
  // 1. Valid wrong_category WITHOUT training consent -> training_consent_at & version MUST be null
  const noConsent = validateAndBuildFeedbackPayload({
    scanRecordId: "scan-1",
    userId: "user-1",
    detectionIndex: 0,
    feedbackType: "wrong_category",
    sourceComponent: "yolo_detector",
    modelVersion: ACTIVE_YOLO_MODEL_VERSION,
    predictedCategory: "Plastic",
    suggestedCategory: "Metal",
    predictedConfidence: 0.78,
    predictedBbox: { x_center: 0.5, y_center: 0.5, width: 0.3, height: 0.3 },
    suggestedBbox: null,
    notes: "Aluminum soda can",
    trainingConsent: false,
    nowIso: "2026-12-06T12:00:00.000Z",
  });
  assert.equal(noConsent.ok, true);
  if (noConsent.ok) {
    assert.equal(noConsent.payload.training_consent, false);
    assert.equal(noConsent.payload.training_consent_at, null);
    assert.equal(noConsent.payload.training_consent_version, null);
  }

  // 2. Valid missed_object WITH explicit training consent
  const withConsent = validateAndBuildFeedbackPayload({
    scanRecordId: "scan-1",
    userId: "user-1",
    detectionIndex: null,
    feedbackType: "missed_object",
    sourceComponent: "yolo_detector",
    modelVersion: ACTIVE_YOLO_MODEL_VERSION,
    predictedCategory: null,
    suggestedCategory: "Glass",
    predictedConfidence: null,
    predictedBbox: null,
    suggestedBbox: { x_center: 0.25, y_center: 0.75, width: 0.2, height: 0.2 },
    notes: "Clear glass jar near corner",
    trainingConsent: true,
    nowIso: "2026-12-06T12:00:00.000Z",
  });
  assert.equal(withConsent.ok, true);
  if (withConsent.ok) {
    assert.equal(withConsent.payload.training_consent, true);
    assert.equal(withConsent.payload.training_consent_at, "2026-12-06T12:00:00.000Z");
    assert.equal(withConsent.payload.training_consent_version, TRAINING_CONSENT_VERSION);
  }

  // 3. Rejects missed_object without drawn bounding box
  const missingBox = validateAndBuildFeedbackPayload({
    scanRecordId: "scan-1",
    userId: "user-1",
    detectionIndex: null,
    feedbackType: "missed_object",
    sourceComponent: "yolo_detector",
    modelVersion: ACTIVE_YOLO_MODEL_VERSION,
    predictedCategory: null,
    suggestedCategory: "Glass",
    predictedConfidence: null,
    predictedBbox: null,
    suggestedBbox: null,
    notes: "",
    trainingConsent: false,
  });
  assert.equal(missingBox.ok, false);

  // 4. Rejects wrong_category when suggested === predicted
  const sameCategory = validateAndBuildFeedbackPayload({
    scanRecordId: "scan-1",
    userId: "user-1",
    detectionIndex: 0,
    feedbackType: "wrong_category",
    sourceComponent: "yolo_detector",
    modelVersion: ACTIVE_YOLO_MODEL_VERSION,
    predictedCategory: "Plastic",
    suggestedCategory: "Plastic",
    predictedConfidence: 0.9,
    predictedBbox: null,
    suggestedBbox: null,
    notes: "",
    trainingConsent: false,
  });
  assert.equal(sameCategory.ok, false);

  // 5. Source component resolution separates disposal guidance & Gemini from YOLO
  assert.equal(resolveFeedbackSourceComponent("wrong_disposal_guidance"), "disposal_guide");
  assert.equal(resolveFeedbackSourceComponent("wrong_bbox"), "yolo_detector");
  assert.equal(resolveFeedbackSourceComponent("wrong_category", "gemini"), "gemini_analysis");
});

test("Admin review safeguards prevent unconsented, Gemini, disposal-guide, and locked test split leakage", () => {
  // Non-consented YOLO approval -> approved feedback ONLY, NO training example
  const unconsentedReview = validateAndBuildAdminReviewRpcInput({
    feedbackId: "fb-1",
    decision: "approved",
    reviewerNote: "Verified wrong class",
    trainingConsent: false,
    sourceComponent: "yolo_detector",
    annotations: [
      { class_id: 3, class_name: "Metal", bbox: { x_center: 0.5, y_center: 0.5, width: 0.2, height: 0.2 } },
    ],
    datasetSplit: "train",
    datasetVersion: "evo-verified-v1",
    imageWidth: 1024,
    imageHeight: 768,
  });
  assert.equal(unconsentedReview.ok, true);
  if (unconsentedReview.ok) {
    assert.equal(unconsentedReview.createsTrainingExample, false);
    assert.equal(unconsentedReview.rpcInput.p_annotations, null);
    assert.equal(unconsentedReview.rpcInput.p_dataset_split, null);
  }

  // Gemini / Disposal guide approval -> NEVER creates YOLO training example even if consented
  assert.equal(
    isEligibleForYoloTrainingExample({
      decision: "approved",
      trainingConsent: true,
      sourceComponent: "gemini_analysis",
    }),
    false
  );
  assert.equal(
    isEligibleForYoloTrainingExample({
      decision: "approved",
      trainingConsent: true,
      sourceComponent: "disposal_guide",
    }),
    false
  );

  // Locked 'test' split MUST be rejected during feedback approval
  const testSplitBlocked = validateAndBuildAdminReviewRpcInput({
    feedbackId: "fb-2",
    decision: "approved",
    reviewerNote: "Trying to assign test",
    trainingConsent: true,
    sourceComponent: "yolo_detector",
    annotations: [
      { class_id: 3, class_name: "Metal", bbox: { x_center: 0.5, y_center: 0.5, width: 0.2, height: 0.2 } },
    ],
    datasetSplit: "test",
    datasetVersion: "evo-verified-v1",
    imageWidth: 1024,
    imageHeight: 768,
  });
  assert.equal(testSplitBlocked.ok, false);

  // Valid consented YOLO approval creates complete sanitized RPC payload
  const consentedYolo = validateAndBuildAdminReviewRpcInput({
    feedbackId: "fb-3",
    decision: "approved",
    reviewerNote: "Full image verified",
    trainingConsent: true,
    sourceComponent: "yolo_detector",
    annotations: [
      {
        class_id: 3,
        class_name: "Metal",
        bbox: { x_center: 0.4, y_center: 0.5, width: 0.2, height: 0.3 },
        sourceObjectId: "OBJ-01",
      },
    ],
    datasetSplit: "train",
    datasetVersion: "evo-verified-v1",
    imageWidth: 1200,
    imageHeight: 900,
  });
  assert.equal(consentedYolo.ok, true);
  if (consentedYolo.ok) {
    assert.equal(consentedYolo.createsTrainingExample, true);
    assert.equal(consentedYolo.rpcInput.p_dataset_split, "train");
    assert.equal(consentedYolo.rpcInput.p_annotations?.length, 1);
    assert.equal("sourceObjectId" in consentedYolo.rpcInput.p_annotations![0], false);
  }
});

test("buildInitialAdminAnnotations preserves unaffected objects while applying user suggestion", () => {
  const draft = buildInitialAdminAnnotations({
    scanDetections: [
      { detectionIndex: 0, objectId: "OBJ-01", detectedClass: "Plastic", category: "Plastic", box2d: [100, 100, 400, 400] },
      { detectionIndex: 1, objectId: "OBJ-02", detectedClass: "Cardboard", category: "Cardboard", box2d: [500, 500, 900, 900] },
    ],
    feedback: {
      feedback_type: "wrong_category",
      detection_index: 0,
      suggested_category: "Metal",
      suggested_bbox: null,
    },
  });
  assert.equal(draft.length, 2);
  assert.equal(draft[0].class_name, "Metal");
  assert.equal(draft[0].class_id, 3);
  assert.equal(draft[1].class_name, "Cardboard");
  assert.equal(draft[1].class_id, 0);
});

test("Dataset summary & Ultralytics export deduplicate scan_record_ids, exclude test split, and block annotated images", () => {
  const examples: AiTrainingExampleRecord[] = [
    {
      id: "ex-1",
      scan_record_id: "scan-A",
      feedback_id: "fb-1",
      storage_path: "user1/batch1/orig-a.jpg",
      image_width: 1000,
      image_height: 800,
      annotations: [{ class_id: 6, class_name: "Plastic", bbox: { x_center: 0.5, y_center: 0.5, width: 0.2, height: 0.4 } }],
      annotation_format: EVO_ANNOTATION_FORMAT,
      dataset_split: "train",
      dataset_version: "evo-verified-v1",
      is_active: true,
      created_at: "2026-12-01T10:00:00Z",
      updated_at: "2026-12-02T10:00:00Z",
    },
    {
      // Duplicate of scan-A in val split (cross-split leakage test!)
      id: "ex-1-old",
      scan_record_id: "scan-A",
      feedback_id: "fb-0",
      storage_path: "user1/batch1/orig-a.jpg",
      image_width: 1000,
      image_height: 800,
      annotations: [{ class_id: 6, class_name: "Plastic", bbox: { x_center: 0.5, y_center: 0.5, width: 0.2, height: 0.4 } }],
      annotation_format: EVO_ANNOTATION_FORMAT,
      dataset_split: "val",
      dataset_version: "evo-verified-v1",
      is_active: true,
      created_at: "2026-11-30T10:00:00Z",
      updated_at: "2026-11-30T10:00:00Z",
    },
    {
      // Frozen test benchmark row (MUST be excluded from train/val export)
      id: "ex-test",
      scan_record_id: "scan-TEST",
      feedback_id: null,
      storage_path: "user1/batch1/orig-test.jpg",
      image_width: 1000,
      image_height: 800,
      annotations: [{ class_id: 3, class_name: "Metal", bbox: { x_center: 0.3, y_center: 0.3, width: 0.2, height: 0.2 } }],
      annotation_format: EVO_ANNOTATION_FORMAT,
      dataset_split: "test",
      dataset_version: "evo-verified-v1",
      is_active: true,
      created_at: "2026-12-01T10:00:00Z",
      updated_at: null,
    },
    {
      // Annotated preview accidentally stored (MUST be blocked!)
      id: "ex-bad-annotated",
      scan_record_id: "scan-BAD",
      feedback_id: null,
      storage_path: "user1/batch1/scan-annotated.webp",
      image_width: 1000,
      image_height: 800,
      annotations: [{ class_id: 2, class_name: "Glass", bbox: { x_center: 0.4, y_center: 0.4, width: 0.2, height: 0.2 } }],
      annotation_format: EVO_ANNOTATION_FORMAT,
      dataset_split: "train",
      dataset_version: "evo-verified-v1",
      is_active: true,
      created_at: "2026-12-01T10:00:00Z",
      updated_at: null,
    },
  ];

  const summary = summarizeVerifiedDataset(examples);
  assert.equal(summary.splitLeakageDetected, true);
  assert.deepEqual(summary.leakedScanRecordIds, ["scan-A"]);

  const bundle = buildUltralyticsYoloExportBundle(examples, "evo-verified-v2");
  assert.equal(bundle.exportedExampleCount, 1);
  assert.equal(bundle.skippedDuplicateCount, 1);
  assert.equal(bundle.skippedTestSplitCount, 1);
  assert.equal(bundle.skippedInvalidCount, 1);
  assert.equal(bundle.trainCount, 1);
  assert.equal(bundle.valCount, 0);
  assert.ok(bundle.dataYaml.includes(`nc: ${EVO_YOLO_CLASS_CATALOG.length}`));
  assert.ok(bundle.dataYaml.includes("6: Plastic"));
  assert.equal(
    bundle.labelFiles[0].content.trim(),
    formatYoloLabelLine({
      class_id: 6,
      bbox: { x_center: 0.5, y_center: 0.5, width: 0.2, height: 0.4 },
    })
  );

  // ZIP builder produces valid PKZIP signature bytes
  const zipBytes = buildZipArchive([
    { path: "data.yaml", data: bundle.dataYaml },
    { path: bundle.labelFiles[0].relativePath, data: bundle.labelFiles[0].content },
  ]);
  assert.equal(zipBytes[0], 0x50); // 'P'
  assert.equal(zipBytes[1], 0x4b); // 'K'
  assert.equal(zipBytes[2], 0x03);
  assert.equal(zipBytes[3], 0x04);
});

test("Model promotion safeguards block EVO-Scans artifacts, missing test evaluation, and detect regressions", () => {
  const baseProd: AiModelVersionRecord = {
    id: "m-prod",
    version_tag: "waste_yolo_v2_base",
    model_name: "EVO Waste YOLO v2",
    architecture: "YOLOv8n-ONNX",
    status: "production",
    artifact_storage_path: "evo-model-registry/waste_yolo_v2_base.onnx",
    training_run_id: null,
    dataset_version: "base",
    notes: null,
    metrics: null,
    promoted_at: "2026-11-01T00:00:00Z",
    promoted_by: "admin-1",
    created_at: "2026-11-01T00:00:00Z",
  };

  const prodEval: AiEvaluationRunRecord = {
    id: "eval-prod",
    model_version_id: "m-prod",
    baseline_model_version_id: null,
    dataset_split: "test",
    dataset_version: "frozen-test-v1",
    benchmark_name: "EVO Frozen Benchmark v1",
    status: "completed",
    passed: true,
    precision: 0.84,
    recall: 0.81,
    map50: 0.82,
    map50_95: 0.61,
    per_class_metrics: [],
    confusion_matrix: null,
    inference_latency_ms: 42,
    model_size_mb: 12.1,
    sample_count: 250,
    notes: null,
    evaluated_at: "2026-11-01T00:00:00Z",
    created_at: "2026-11-01T00:00:00Z",
  };

  // 1. Blocked if artifact is stored in private user EVO-Scans bucket
  const badArtifactCandidate: AiModelVersionRecord = {
    ...baseProd,
    id: "m-bad-bucket",
    version_tag: "candidate-bad",
    status: "candidate",
    artifact_storage_path: "EVO-Scans/models/candidate.onnx",
  };
  const badBucketRes = evaluateModelPromotionEligibility({
    candidate: badArtifactCandidate,
    candidateEvaluations: [{ ...prodEval, id: "e1", model_version_id: "m-bad-bucket" }],
    productionModel: baseProd,
    productionEvaluation: prodEval,
  });
  assert.equal(badBucketRes.eligible, false);
  assert.ok(badBucketRes.reasons.some((r) => r.includes("EVO-Scans")));

  // 2. Blocked if no completed test evaluation exists
  const unevaluatedCandidate: AiModelVersionRecord = {
    ...baseProd,
    id: "m-uneval",
    version_tag: "candidate-uneval",
    status: "candidate",
    artifact_storage_path: "evo-model-registry/candidate-uneval.onnx",
  };
  const unevalRes = evaluateModelPromotionEligibility({
    candidate: unevaluatedCandidate,
    candidateEvaluations: [],
    productionModel: baseProd,
    productionEvaluation: prodEval,
  });
  assert.equal(unevalRes.eligible, false);

  // 3. Eligible when passing test eval + valid private artifact, and detects improvement vs regression
  const passingCandidate: AiModelVersionRecord = {
    ...baseProd,
    id: "m-pass",
    version_tag: "candidate-v2",
    status: "candidate",
    artifact_storage_path: "evo-model-registry/candidate-v2.onnx",
  };
  const passingEval: AiEvaluationRunRecord = {
    ...prodEval,
    id: "eval-pass",
    model_version_id: "m-pass",
    map50: 0.86,
    map50_95: 0.65,
    precision: 0.87,
    recall: 0.84,
    inference_latency_ms: 40,
  };
  const passRes = evaluateModelPromotionEligibility({
    candidate: passingCandidate,
    candidateEvaluations: [passingEval],
    productionModel: baseProd,
    productionEvaluation: prodEval,
  });
  assert.equal(passRes.eligible, true);
  assert.equal(passRes.regressionDetected, false);
  assert.equal(passRes.deltas.map50, 0.04);

  // Verify class resolver maps all 8 dashboard categories cleanly to 0..8 model classes
  assert.equal(resolveEvoYoloClass("Cardboard").class_id, 0);
  assert.equal(resolveEvoYoloClass("Organic").class_id, 1);
  assert.equal(resolveEvoYoloClass("Glass").class_id, 2);
  assert.equal(resolveEvoYoloClass("Metal").class_id, 3);
  assert.equal(resolveEvoYoloClass("Other").class_id, 4);
  assert.equal(resolveEvoYoloClass("Paper").class_id, 5);
  assert.equal(resolveEvoYoloClass("Plastic").class_id, 6);
  assert.equal(resolveEvoYoloClass("Textile").class_id, 7);
  assert.equal(resolveEvoYoloClass("Vegetation").class_id, 8);
});
