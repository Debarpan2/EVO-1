#!/usr/bin/env python3
"""
EVO Intelligence — Batch Fine-Tuning Runner for Waste YOLO v2 (Ultralytics YOLOv8)

Important:
- EVO's web repository ships exported inference ONNX weights (/public/waste_yolo_v2_best.onnx).
  ONNX is an inference-only format and cannot be directly backpropagated for fine-tuning.
- To fine-tune EVO's detector, run this script on a GPU host with:
    1) Trainable PyTorch base weights (e.g., waste_yolo_v2_best.pt or yolov8n.pt)
    2) The verified dataset ZIP exported from EVO Intelligence -> VERIFIED DATASET
    3) Representative samples from the original base dataset merged into train/val
       to prevent catastrophic forgetting.
- Gemini Vision / disposal guidance is NEVER trained by this script.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import zipfile
from pathlib import Path


def extract_dataset(zip_path: Path, work_dir: Path) -> Path:
    dataset_dir = work_dir / "dataset"
    if dataset_dir.exists():
        shutil.rmtree(dataset_dir)
    dataset_dir.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zip_path, "r") as zf:
        zf.extractall(dataset_dir)
    data_yaml = dataset_dir / "data.yaml"
    if not data_yaml.exists():
        raise FileNotFoundError(f"Exported dataset archive missing data.yaml: {zip_path}")
    return data_yaml


def main() -> int:
    parser = argparse.ArgumentParser(description="Fine-tune EVO Waste YOLO v2 from verified dataset ZIP")
    parser.add_argument("--dataset-zip", required=True, help="Path to evo-yolo-dataset-*.zip exported from EVO Intelligence")
    parser.add_argument("--base-weights", required=True, help="Path to trainable .pt checkpoint (e.g. waste_yolo_v2_best.pt)")
    parser.add_argument("--output-dir", default="./runs/evo_finetune", help="Output directory for weights & ONNX export")
    parser.add_argument("--imgsz", type=int, default=256, help="Input resolution (256 matches waste_yolo_v2_best.onnx)")
    parser.add_argument("--epochs", type=int, default=30, help="Number of fine-tuning epochs")
    parser.add_argument("--batch", type=int, default=16, help="Batch size")
    parser.add_argument("--freeze", type=int, default=10, help="Number of backbone layers to freeze to reduce forgetting")
    parser.add_argument("--lr0", type=float, default=0.001, help="Initial learning rate for fine-tuning")
    parser.add_argument("--patience", type=int, default=10, help="Early stopping patience")
    parser.add_argument("--version-tag", required=True, help="Candidate version tag (e.g. waste_yolo_v2_ft_20261206)")
    args = parser.parse_args()

    try:
        from ultralytics import YOLO
    except ImportError:
        print(
            "ERROR: ultralytics is not installed. Install PyTorch + Ultralytics on your GPU host:\n"
            "  pip install ultralytics onnx onnxslim",
            file=sys.stderr,
        )
        return 2

    base_weights = Path(args.base_weights)
    if not base_weights.exists() or base_weights.suffix.lower() != ".pt":
        print(
            f"ERROR: Valid PyTorch .pt base weights are required for fine-tuning (got: {base_weights}).",
            file=sys.stderr,
        )
        return 2

    work_dir = Path(args.output_dir) / args.version_tag
    work_dir.mkdir(parents=True, exist_ok=True)
    data_yaml = extract_dataset(Path(args.dataset_zip), work_dir)

    print(f"[EVO Training] Starting batch fine-tuning for {args.version_tag}")
    print(f"[EVO Training] Base weights: {base_weights}")
    print(f"[EVO Training] Dataset YAML: {data_yaml}")

    model = YOLO(str(base_weights))
    results = model.train(
        data=str(data_yaml),
        epochs=args.epochs,
        imgsz=args.imgsz,
        batch=args.batch,
        freeze=args.freeze,
        lr0=args.lr0,
        patience=args.patience,
        project=str(work_dir),
        name="train",
        exist_ok=True,
        verbose=True,
    )

    best_pt = work_dir / "train" / "weights" / "best.pt"
    if not best_pt.exists():
        print("ERROR: Training completed without producing best.pt", file=sys.stderr)
        return 1

    # Export candidate to ONNX compatible with onnxruntime-web in EVO
    exported_model = YOLO(str(best_pt))
    onnx_path = exported_model.export(
        format="onnx",
        imgsz=args.imgsz,
        opset=12,
        simplify=True,
        dynamic=False,
    )

    summary = {
        "version_tag": args.version_tag,
        "base_weights": str(base_weights),
        "best_pt_path": str(best_pt),
        "exported_onnx_path": str(onnx_path),
        "imgsz": args.imgsz,
        "epochs": args.epochs,
        "freeze": args.freeze,
        "lr0": args.lr0,
        "metrics_keys": list(getattr(results, "results_dict", {}).keys()),
    }
    summary_path = work_dir / "training_summary.json"
    summary_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(f"[EVO Training] Complete. Summary written to {summary_path}")
    print(f"[EVO Training] Next step: evaluate {onnx_path} against the frozen test benchmark using evaluate_evo_yolo.py")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
