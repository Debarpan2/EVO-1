# EVO Intelligence — External YOLO Fine-Tuning & Evaluation Guide

## Model Weights & Runtime Feasibility
- EVO's active browser detector uses `/public/waste_yolo_v2_best.onnx` (`256x256`, 9 waste classes, `onnxruntime-web` WASM).
- ONNX is an exported inference graph and **cannot** be directly fine-tuned via backpropagation inside the Node.js web server.
- Real fine-tuning requires:
  1. The original PyTorch `.pt` checkpoint (e.g., `waste_yolo_v2_best.pt`) or a YOLOv8 `.pt` base model (`yolov8n.pt`) + representative baseline training samples (to prevent catastrophic forgetting).
  2. A Python GPU host with `ultralytics`, `torch`, `onnx`, and `onnxslim`.
- **Gemini Vision & Disposal Guidance** are NOT fine-tuned through this YOLO pipeline; their corrections are reviewed separately as prompt/guidance quality feedback.

## Workflow
1. Approve consented YOLO corrections in **EVO Intelligence → FEEDBACK REVIEW** (calls `public.admin_review_scan_feedback()`).
2. Export the Ultralytics YOLO dataset ZIP in **EVO Intelligence → VERIFIED DATASET** (untouched originals from `EVO-Scans/storage_path`, never annotated previews).
3. Run batch fine-tuning on your GPU host:
   ```bash
   python3 training/train_evo_yolo.py \
     --dataset-zip ./evo-yolo-dataset-evo-verified-v1.zip \
     --base-weights ./weights/waste_yolo_v2_best.pt \
     --imgsz 256 \
     --epochs 30 \
     --freeze 10 \
     --version-tag waste_yolo_v2_ft_20261206
   ```
4. Evaluate the exported candidate ONNX/PT artifact against your locked independent `test` benchmark:
   ```bash
   python3 training/evaluate_evo_yolo.py \
     --model ./runs/evo_finetune/waste_yolo_v2_ft_20261206/train/weights/best.onnx \
     --test-yaml ./frozen_benchmark/data.yaml \
     --imgsz 256 \
     --output-json ./runs/evo_finetune/waste_yolo_v2_ft_20261206/eval_test.json
   ```
5. Store the candidate model artifact in a **private model registry bucket** (never in `EVO-Scans`), register it in `public.ai_model_versions` + `public.ai_evaluation_runs`, review deltas in **EVO Intelligence → MODEL PERFORMANCE**, and promote manually via `public.promote_ai_model_version()`.
