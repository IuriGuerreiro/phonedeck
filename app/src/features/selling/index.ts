import { ShoppingBag } from "lucide-react";
import { lazy } from "react";
import type { Feature } from "../types";
export const feature: Feature = { id: "selling", label: "Selling", icon: ShoppingBag, group: "Content", page: lazy(() => import("./Page")) };
