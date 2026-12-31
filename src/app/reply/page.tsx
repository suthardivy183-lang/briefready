import type { Metadata } from "next";
import { ShareableReplyView } from "@/components/ShareableReplyView";

export const metadata: Metadata = {
  title: "Quick-Reply Card — BriefReady",
  description:
    "Passwordless, zero-database client clarification card. Tap quick answers and copy your reply back.",
};

export default function ReplyPage() {
  return <ShareableReplyView />;
}
