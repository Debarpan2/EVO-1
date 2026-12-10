#!/usr/bin/env python3
"""
EVO Intelligence — Independent Frozen Test Benchmark Evaluator

Evaluates a candidate YOLO model (.pt or .onnx) against a locked, independent
`test` benchmark dataset and outputs a JSON report compatible with
`public.ai_evaluation_runs`.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
from pathlib import Path


def main() -> int:
    parser = argparse.ArgumentParser(description="Evaluate EVO YOLO model on frozen test benchmark")
    parser.add_argument("--model", required=True, help="Path to candidate .pt or .onnx model artifact")
    parser.add_argument("--test-yaml", required=True, help="Path to locked independent test benchmark data.yaml")
    parser.add_argument("--imgsz", type=int, default=256, help="Input resolution")
    parser.add_argument("--min-map50", type=float, default=0.55, help="Minimum mAP50 gate to pass")
    parser.add_argument("--output-json", required=True, help="Path to save evaluation JSON for ai_evaluation_runs")
    args = parser.parse_args()

    try:
        from ultralytics import YOLO
    except ImportError:
        print("ERROR: ultralytics is not installed on this machine.", file=sys.stderr)
        return 2

    model_path = Path(args.model)
    if not model_path.exists():
        print(f"ERROR: Model file not found: {model_path}", file=sys.stderr)
        return 2

    model = YOLO(str(model_path))
    t0 = time.perf_counter()
    metrics = model.val(
        data=args.test_yaml,
        split="test",
        imgsz=args.imgsz,
        verbose=False,
    )
    elapsed_ms = (time.perf_counter() - t0) * 1000.0

    precision = float(metrics.box.mp)
    recall = float(metrics.box.mr)
    map50 = float(metrics.box.map50)
    map50_95 = float(metrics.box.map)
    speed_ms = float(metrics.speed.get("inference", elapsed_ms)) if isinstance(metrics.speed, dict) else elapsed_ms
    size_mb = round(model_path.stat().st_size / (1024 * 1024), 3)

    names = metrics.names if isinstance(metrics.names, dict) else {}
    per_class = []
    for idx, ap50 in enumerate(getattr(metrics.box, "ap50", [])):
        per_class.append(
            {
                "class_id": idx,
                "class_name": str(names.get(idx, f"class_{idx}")),
                "precision": float(metrics.box.p[idx]) if idx < len(metrics.box.p) else precision,
                "recall": float(metrics.box.r[idx]) if idx < len(metrics.box.r) else recall,
                "map50": float(ap50),
                "map50_95": float(metrics.box.ap[idx]) if idx < len(metrics.box.ap) else map50_95,
            }
        )

    confusion = None
    if getattr(metrics, "confusion_matrix", None) is not None:
        cm = metrics.confusion_matrix
        if hasattr(cm, "matrix") and cm.matrix is not None:
            labels = [str(names.get(i, f"class_{i}")) for i in range(len(names))] + ["background"]
            confusion = {
                "labels": labels,
                "matrix": cm.matrix.astype(int).tolist(),
            }

    passed = map50 >= args.min_map50

    payload = {
        "passed": passed,
        "metrics": {
            "dataset_split": "test",
            "status": "completed",
            "precision": round(precision, 6),
            "recall": round(recall, 6),
            "map50": round(map50, 6),
            "map50_95": round(map50_95, 6),
            "inference_latency_ms": round(speed_ms, 2),
            "model_size_mb": size_mb,
            "evaluated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        },
        "per_class_metrics": per_class,
        "confusion_matrix": confusion,
    }

    out_path = Path(args.output_json)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(f"[EVO Eval] mAP50={map50:.4f}, mAP50-95={map50_95:.4f}, P={precision:.4f}, R={recall:.4f}, passed={passed}")
    print(f"[EVO Eval] Saved JSON report to {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
