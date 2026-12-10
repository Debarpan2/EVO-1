import test from "node:test";
import assert from "node:assert/strict";
import { diagnoseSupabaseConfig } from "../lib/supabase";
import type { YoloScanSession } from "../types/yolo";
import {
  MAX_SCAN_UPLOAD_BYTES,
  RESUMABLE_UPLOAD_THRESHOLD_BYTES,
  SUPABASE_SCANS_BUCKET,
  buildScanStoragePath,
  buildSupabaseDetectionsPayload,
  classifySupabasePostgrestError,
  classifySupabaseStorageError,
  cloudRecordToYoloSession,
  createBatchUuid,
  isSafeSignedUrl,
  normalizeScanRecordRow,
  persistScanToSupabase,
  sanitizeUploadFilename,
  validateUploadBlob,
} from "./supabaseScans";

const SAMPLE_SESSION: YoloScanSession = {
  id: "scan-test-1",
  scannedAtIso: "2026-12-04T12:00:00.000Z",
  scannedAtLabel: "Dec 4, 12:00 PM",
  imageLabel: "Mixed Bin Photo",
  imageThumbnailDataUrl: "",
  imageWidth: 1024,
  imageHeight: 768,
  sceneSummary: "Two recyclable items detected.",
  totalObjects: 2,
  geminiStatus: "complete",
  modelUsed: "gemini-2.5-flash",
  objects: [
    {
      objectId: "OBJ-01",
      yoloId: 1,
      index: 1,
      detectedClass: "bottle",
      displayLabel: "PET Bottle",
      category: "Plastic",
      confidence: 0.93,
      pixelBox: [20, 20, 200, 400],
      box2d: [26, 19, 520, 195],
      polygon: [
        [19, 26],
        [195, 26],
        [195, 520],
        [19, 520],
      ],
      hasSegmentation: false,
      accentColor: "#38BDF8",
      analysisStatus: "ready",
      analysis: {
        objectId: "OBJ-01",
        detectedObjectName: "PET Bottle",
        refinedTitle: "Clear PET Water Bottle",
        materialType: "PET (#1 Plastic)",
        materialDetails: "Clear polyethylene terephthalate bottle",
        uncertaintyNote: "",
        wasteClassification: "Recyclable Plastic",
        dashboardCategory: "Plastic",
        isUncertain: false,
        disposalInstructions: "Empty, rinse, and place in dry plastics recycling.",
        preparationSteps: ["Rinse bottle", "Flatten if accepted"],
        canBeRecycled: "Yes",
        howToRecycle: "Place in municipal plastic bin.",
        specialCollectionRequired: false,
        specialCollectionNote: "",
        canBeReused: true,
        reuseGuidance: "",
        environmentalImpact: "",
        whyDisposalMatters: "",
        howRecyclingHelps: "",
        practicalRecommendations: [],
        hazardousWarning: "",
      },
    },
    {
      objectId: "OBJ-02",
      yoloId: 2,
      index: 2,
      detectedClass: "can",
      displayLabel: "Aluminium Can",
      category: "Metal",
      confidence: 0.88,
      pixelBox: [300, 100, 480, 350],
      box2d: [130, 293, 455, 468],
      polygon: [
        [293, 130],
        [468, 130],
        [468, 455],
        [293, 455],
      ],
      hasSegmentation: false,
      accentColor: "#34D399",
      analysisStatus: "ready",
      analysis: null,
    },
  ],
};

test("SUPABASE_SCANS_BUCKET matches exact case-sensitive EVO-Scans bucket", () => {
  assert.equal(SUPABASE_SCANS_BUCKET, "EVO-Scans");
});

test("diagnoseSupabaseConfig rejects Dashboard URLs, missing env, and secret keys", () => {
  const missing = diagnoseSupabaseConfig({ url: "", key: "" });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.reason, "missing_env");

  const dash = diagnoseSupabaseConfig({
    url: "https://supabase.com/dashboard/project/dtntoxnxrvigylnyobhi",
    key: "sb_publishable_demo_key",
  });
  assert.equal(dash.ok, false);
  if (!dash.ok) {
    assert.equal(dash.reason, "invalid_url");
    assert.match(dash.message, /Dashboard/i);
  }

  const secret = diagnoseSupabaseConfig({
    url: "https://dtntoxnxrvigylnyobhi.supabase.co",
    key: "sb_secret_not_allowed",
  });
  assert.equal(secret.ok, false);
  if (!secret.ok) assert.equal(secret.reason, "forbidden_key");

  const valid = diagnoseSupabaseConfig({
    url: "https://dtntoxnxrvigylnyobhi.supabase.co",
    key: "sb_publishable_demo_key",
  });
  assert.equal(valid.ok, true);
});

test("createBatchUuid generates valid RFC 4122 v4 UUIDs", () => {
  const idA = createBatchUuid();
  const idB = createBatchUuid();
  const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  assert.match(idA, uuidRe);
  assert.match(idB, uuidRe);
  assert.notEqual(idA, idB);
});

test("buildScanStoragePath enforces user-ID/batch-ID/unique-filename structure and sanitizes traversal", () => {
  const path = buildScanStoragePath(
    "user-123",
    "batch-456",
    "../../My Photo (1).PNG",
    "image/png"
  );
  const parts = path.split("/");
  assert.equal(parts.length, 3);
  assert.equal(parts[0], "user-123");
  assert.equal(parts[1], "batch-456");
  assert.match(parts[2], /^\d+-[a-f0-9]{8}-my-photo-1\.png$/);
  assert.equal(sanitizeUploadFilename("weird name!.jpeg", "image/jpeg"), "weird-name.jpg");
});

test("validateUploadBlob enforces 10 MB limit, non-empty size, and supported MIME/formats", () => {
  assert.equal(
    validateUploadBlob({ size: 1024, type: "image/jpeg" }, "test.jpg").valid,
    true
  );
  assert.equal(
    validateUploadBlob({ size: RESUMABLE_UPLOAD_THRESHOLD_BYTES + 1, type: "image/webp" }, "big.webp")
      .valid,
    true
  );
  assert.equal(validateUploadBlob({ size: 0, type: "image/png" }, "empty.png").valid, false);
  assert.equal(
    validateUploadBlob({ size: MAX_SCAN_UPLOAD_BYTES + 1, type: "image/jpeg" }, "huge.jpg").valid,
    false
  );
  assert.equal(
    validateUploadBlob({ size: 500, type: "application/pdf" }, "doc.pdf").valid,
    false
  );
  assert.equal(
    validateUploadBlob({ size: 500, type: "text/plain" }, "fake.jpg").valid,
    false
  );
});

test("isSafeSignedUrl allows only https or localhost http URLs", () => {
  assert.equal(
    isSafeSignedUrl("https://xyz.supabase.co/storage/v1/object/sign/EVO-Scans/u/b/f.jpg?token=abc"),
    true
  );
  assert.equal(isSafeSignedUrl("http://localhost:54321/storage/v1/object/sign/a"), true);
  assert.equal(isSafeSignedUrl("javascript:alert(1)"), false);
  assert.equal(isSafeSignedUrl("data:text/html,<script>"), false);
  assert.equal(isSafeSignedUrl(""), false);
});

test("classifySupabaseStorageError and classifySupabasePostgrestError preserve codes and classify failures", () => {
  const bucketErr = classifySupabaseStorageError({
    status: 400,
    statusCode: "404",
    message: "Bucket not found",
  });
  assert.equal(bucketErr.reason, "bucket_not_found");
  assert.match(bucketErr.message, /EVO-Scans/);
  assert.equal(bucketErr.errorDetails.code, "404");

  const stRls = classifySupabaseStorageError({
    statusCode: "403",
    message: "new row violates row-level security policy",
  });
  assert.equal(stRls.reason, "storage_permission_denied");

  const dbPerm = classifySupabasePostgrestError(
    {
      code: "42501",
      message: "permission denied for table scan_records",
      hint: "GRANT SELECT, INSERT ON public.scan_records TO authenticated;",
    },
    403
  );
  assert.equal(dbPerm.reason, "db_permission_denied");
  assert.equal(dbPerm.errorDetails.status, 403);
  assert.equal(dbPerm.errorDetails.code, "42501");
  assert.match(dbPerm.message, /42501/);

  const schemaErr = classifySupabasePostgrestError(
    {
      code: "PGRST204",
      message: "Could not find the 'image_path' column of 'scan_records' in the schema cache",
    },
    400
  );
  assert.equal(schemaErr.reason, "db_schema_mismatch");

  const notNullErr = classifySupabasePostgrestError(
    {
      code: "23502",
      message: 'null value in column "mime_type" of relation "scan_records" violates not-null constraint',
    },
    400
  );
  assert.equal(notNullErr.reason, "db_schema_mismatch");
  assert.equal(notNullErr.errorDetails.code, "23502");
});

test("buildSupabaseDetectionsPayload preserves all detected objects and category counts", () => {
  const payload = buildSupabaseDetectionsPayload(SAMPLE_SESSION, {
    filename: "mixed-bin.jpg",
    mimeType: "image/jpeg",
    fileSizeBytes: 204800,
  });
  assert.equal(payload.totalObjects, 2);
  assert.deepEqual(payload.categories, ["Metal", "Plastic"]);
  assert.equal(payload.categoryCounts.Plastic, 1);
  assert.equal(payload.categoryCounts.Metal, 1);
  assert.equal(payload.objects[0].refinedTitle, "Clear PET Water Bottle");
  assert.equal(payload.objects[1].category, "Metal");
});

test("normalizeScanRecordRow uses storage_path, falls back to table metadata columns, and converts back to YoloScanSession", () => {
  const detections = buildSupabaseDetectionsPayload(SAMPLE_SESSION, {
    filename: "mixed-bin.jpg",
    mimeType: "image/jpeg",
    fileSizeBytes: 123456,
  });

  const normalized = normalizeScanRecordRow(
    {
      id: "rec-99",
      user_id: "user-abc",
      batch_id: "batch-xyz",
      storage_path: "user-abc/batch-xyz/123-mixed-bin.jpg",
      created_at: "2026-12-04T12:05:00.000Z",
      detections,
    },
    "https://demo.supabase.co/storage/v1/object/sign/EVO-Scans/test.jpg?token=123"
  );

  assert.ok(normalized);
  assert.equal(normalized.id, "rec-99");
  assert.equal(normalized.batchId, "batch-xyz");
  assert.equal(normalized.storagePath, "user-abc/batch-xyz/123-mixed-bin.jpg");
  assert.equal(normalized.totalObjects, 2);
  assert.equal(normalized.detections.length, 2);

  const fallbackNormalized = normalizeScanRecordRow({
    id: "rec-100",
    user_id: "user-abc",
    batch_id: "batch-xyz",
    storage_path: "user-abc/batch-xyz/999.jpg",
    original_file_name: "fallback-bottle.jpg",
    file_size_bytes: 54321,
    created_at: "2026-12-04T12:05:00.000Z",
    detections: { objects: [] },
  });
  assert.ok(fallbackNormalized);
  assert.equal(fallbackNormalized.filename, "fallback-bottle.jpg");
  assert.equal(fallbackNormalized.fileSizeBytes, 54321);

  const restored = cloudRecordToYoloSession(normalized);
  assert.equal(restored.id, "rec-99");
  assert.equal(restored.objects.length, 2);
  assert.equal(restored.geminiStatus, "complete");
  assert.match(restored.imageThumbnailDataUrl, /^https:\/\/demo\.supabase\.co/);
});

test("buildScanStoragePath generates distinct original and annotated paths within user/batch prefix", () => {
  const orig = buildScanStoragePath("user-123", "batch-456", "Bin Photo.JPG", "image/jpeg", "original");
  const ann = buildScanStoragePath("user-123", "batch-456", "Bin Photo.JPG", "image/webp", "annotated");

  assert.notEqual(orig, ann);
  assert.ok(orig.startsWith("user-123/batch-456/"));
  assert.ok(ann.startsWith("user-123/batch-456/"));
  assert.match(orig, /-orig-bin-photo\.jpg$/);
  assert.match(ann, /-bin-photo-annotated\.webp$/);
});

test("normalizeScanRecordRow preserves dual-image metadata and handles historical scans without annotated fields", () => {
  const detections = buildSupabaseDetectionsPayload(SAMPLE_SESSION, {
    filename: "mixed-bin.jpg",
    mimeType: "image/jpeg",
    fileSizeBytes: 123456,
  });

  const dualRow = normalizeScanRecordRow(
    {
      id: "rec-dual-1",
      user_id: "user-abc",
      batch_id: "batch-xyz",
      storage_path: "user-abc/batch-xyz/100-orig-mixed-bin.jpg",
      annotated_storage_path: "user-abc/batch-xyz/101-mixed-bin-annotated.webp",
      mime_type: "image/jpeg",
      annotated_mime_type: "image/webp",
      file_size_bytes: 123456,
      annotated_file_size_bytes: 65432,
      scanner_mode: "batch",
      created_at: "2026-12-05T08:00:00.000Z",
      detections,
    },
    "https://demo.supabase.co/storage/v1/object/sign/EVO-Scans/orig.jpg?token=1",
    "https://demo.supabase.co/storage/v1/object/sign/EVO-Scans/ann.webp?token=2"
  );

  assert.ok(dualRow);
  assert.equal(dualRow.mimeType, "image/jpeg");
  assert.equal(dualRow.annotatedStoragePath, "user-abc/batch-xyz/101-mixed-bin-annotated.webp");
  assert.equal(dualRow.annotatedMimeType, "image/webp");
  assert.equal(dualRow.annotatedFileSizeBytes, 65432);
  assert.equal(dualRow.scannerMode, "batch");
  assert.match(dualRow.annotatedSignedUrl || "", /ann\.webp/);

  // Legacy record without annotated columns remains valid & non-broken
  const legacyRow = normalizeScanRecordRow(
    {
      id: "rec-legacy-1",
      user_id: "user-abc",
      batch_id: "batch-old",
      storage_path: "user-abc/batch-old/100-legacy.jpg",
      created_at: "2026-12-04T08:00:00.000Z",
      detections,
    },
    "https://demo.supabase.co/storage/v1/object/sign/EVO-Scans/legacy.jpg?token=1",
    null
  );

  assert.ok(legacyRow);
  assert.equal(legacyRow.annotatedStoragePath, null);
  assert.equal(legacyRow.annotatedSignedUrl, null);
  assert.equal(legacyRow.annotatedFileSizeBytes, null);
});

test("persistScanToSupabase returns annotation_failed cleanly when annotation generator throws before storage upload", async () => {
  const origBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: "image/jpeg" });
  const outcome = await persistScanToSupabase({
    session: SAMPLE_SESSION,
    blob: origBlob,
    filename: "sample.jpg",
    batchId: "batch-test-err",
    generateAnnotatedImage: async () => {
      throw new Error("Simulated Canvas failure");
    },
  });

  assert.equal(outcome.ok, false);
  if (!outcome.ok) {
    assert.equal(outcome.reason, "annotation_failed");
    assert.match(outcome.message, /Simulated Canvas failure/);
  }
});

