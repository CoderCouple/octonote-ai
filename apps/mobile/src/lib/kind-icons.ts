/**
 * One icon per kind — the same Lucide icons the web app uses in its sidebar,
 * tables and Home cards, so both apps read the same.
 */
import type { ResourceKind } from "@/features/resources";
import {
  Columns2,
  FileText,
  Folder,
  LayoutGrid,
  type LucideIcon,
} from "lucide-react-native";

export const KIND_ICON: Record<ResourceKind, LucideIcon> = {
  page: FileText,
  canvas: LayoutGrid,
  stack: Columns2,
  project: Folder,
};
