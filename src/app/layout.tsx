import type { Metadata } from "next";
import {
  IBM_Plex_Mono,
  Instrument_Serif,
  Plus_Jakarta_Sans,
} from "next/font/google";
import "./globals.css";
import { MotionProvider } from "@/components/ui/MotionPrimitives";

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: ["400"],
  style: ["normal", "italic"],
  variable: "--font-instrument-serif",
  display: "swap",
});

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-plus-jakarta-sans",
  display: "swap",
});

const ibmPlexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-ibm-plex-mono",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "https://briefready-hazel-sigma.vercel.app",
  ),
  title: "BriefReady — Assumption Firewall for Client Projects",
  description:
    "Turn messy client project messages into verified, editable project briefs without inventing missing facts.",
  icons: {
    icon: [{ url: "/icon.svg", type: "image/svg+xml" }],
  },
  openGraph: {
    title: "BriefReady — Assumption Firewall for Client Projects",
    description:
      "Turn messy client messages into verified project briefs with exact source quotes, Decision Debt scoring, and prioritized client questions.",
    type: "website",
    siteName: "BriefReady",
  },
  twitter: {
    card: "summary_large_image",
    title: "BriefReady — Assumption Firewall for Client Projects",
    description:
      "Verify client requirements verbatim without inventing missing facts.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${instrumentSerif.variable} ${plusJakartaSans.variable} ${ibmPlexMono.variable}`}
    >
      <body className="min-h-screen bg-canvas font-sans text-ink-primary antialiased selection:bg-confirmed-bg selection:text-confirmed-text">
        <MotionProvider>{children}</MotionProvider>
      </body>
    </html>
  );
}
