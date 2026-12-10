import {
  BottleWine,
  Cpu,
  FileText,
  Leaf,
  Package,
  Recycle,
  Shirt,
  Trash2,
} from "lucide-react";
import type { WasteCategory } from "../types/eco";

interface CategoryIconProps {
  category: WasteCategory;
  className?: string;
}

export function CategoryIcon({ category, className = "w-5 h-5" }: CategoryIconProps) {
  switch (category) {
    case "Cardboard":
      return <Package className={className} aria-hidden="true" />;
    case "Metal":
      return <Cpu className={className} aria-hidden="true" />;
    case "Plastic":
      return <Recycle className={className} aria-hidden="true" />;
    case "Paper":
      return <FileText className={className} aria-hidden="true" />;
    case "Organic":
      return <Leaf className={className} aria-hidden="true" />;
    case "Glass":
      return <BottleWine className={className} aria-hidden="true" />;
    case "Textile":
      return <Shirt className={className} aria-hidden="true" />;
    case "Other":
    default:
      return <Trash2 className={className} aria-hidden="true" />;
  }
}
