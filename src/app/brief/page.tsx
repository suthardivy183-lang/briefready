import type { Metadata } from "next";
import { ShareableBriefView } from "@/components/ShareableBriefView";

export const metadata: Metadata = {
  title: "Verified Project Brief — BriefReady",
  description:
    "Read-only, zero-database verified project brief and client scope sign-off dossier.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function BriefSignOffPage() {
  return <ShareableBriefView />;
}
