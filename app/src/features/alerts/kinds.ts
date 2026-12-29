import { CircleHelp, MessageSquareX, ShieldAlert, TriangleAlert, UserX } from "lucide-react";

import type { Alert, AlertKind } from "@/api";
import { accountName, platformLabel } from "@/data/platforms";

export const ALERT_KIND: Record<AlertKind, { label: string; icon: typeof CircleHelp; color: string }> = {
  captcha: { label: "Captcha", icon: ShieldAlert, color: "text-warning" },
  logged_out: { label: "Logged out", icon: UserX, color: "text-destructive" },
  account_warning: { label: "Account warning", icon: TriangleAlert, color: "text-destructive" },
  popup: { label: "Popup", icon: MessageSquareX, color: "text-warning" },
  unknown: { label: "Unknown screen", icon: CircleHelp, color: "text-warning" },
};

export const alertTitle = (a: Alert) =>
  `${ALERT_KIND[a.kind].label}${a.username ? ` on ${accountName({ platform: a.platform, username: a.username })}` : ""}${a.platform ? ` (${platformLabel(a.platform)})` : ""}`;
