import { ImageResponse } from "next/og";

export const alt =
  "BriefReady — The Assumption Firewall for Client Project Briefs";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 64px",
          backgroundColor: "#F7F5EF",
          backgroundImage:
            "radial-gradient(circle at 12% 8%, rgba(4, 120, 87, 0.14), transparent 46%), radial-gradient(circle at 90% 14%, rgba(180, 83, 9, 0.12), transparent 44%)",
          color: "#141517",
          fontFamily: "system-ui, -apple-system, sans-serif",
        }}
      >
        {/* Top Row: Brand & Firewall Pill */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "16px" }}>
            <div
              style={{
                width: "48px",
                height: "48px",
                borderRadius: "14px",
                background:
                  "linear-gradient(180deg, #272B33 0%, #141517 100%)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                boxShadow: "0 10px 24px -8px rgba(20, 21, 23, 0.45)",
              }}
            >
              <svg
                width="26"
                height="26"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#34D399"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z" />
                <path d="m9 12 2 2 4-4" />
              </svg>
            </div>
            <div style={{ display: "flex", alignItems: "baseline", gap: "14px" }}>
              <span
                style={{
                  fontSize: "30px",
                  fontWeight: 700,
                  letterSpacing: "-0.02em",
                }}
              >
                BriefReady
              </span>
              <span
                style={{
                  fontSize: "14px",
                  fontWeight: 600,
                  letterSpacing: "0.12em",
                  textTransform: "uppercase",
                  color: "#047857",
                  backgroundColor: "rgba(236, 253, 245, 0.92)",
                  border: "1px solid #A7F3D0",
                  padding: "6px 14px",
                  borderRadius: "9999px",
                }}
              >
                Assumption Firewall
              </span>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              fontSize: "14px",
              fontWeight: 600,
              color: "#3E4147",
              backgroundColor: "rgba(255, 255, 255, 0.86)",
              border: "1px solid #E5E2D9",
              padding: "8px 16px",
              borderRadius: "9999px",
            }}
          >
            <span
              style={{
                width: "8px",
                height: "8px",
                borderRadius: "9999px",
                backgroundColor: "#047857",
              }}
            />
            Zero DB · Verbatim Grounded
          </div>
        </div>

        {/* Center Hero Copy */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "20px",
            maxWidth: "980px",
          }}
        >
          <div
            style={{
              fontSize: "62px",
              fontWeight: 700,
              lineHeight: 1.08,
              letterSpacing: "-0.03em",
              color: "#141517",
            }}
          >
            Turn messy client messages into verified project briefs.
          </div>
          <div
            style={{
              fontSize: "24px",
              lineHeight: 1.45,
              color: "#3E4147",
              maxWidth: "880px",
            }}
          >
            Exact character-offset source quotes, weighted Decision Debt
            readiness gates, and 3–5 tappable client questions — without
            inventing a single missing fact.
          </div>
        </div>

        {/* Bottom Proof Chips */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderTop: "1px solid #E5E2D9",
            paddingTop: "24px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                padding: "10px 18px",
                borderRadius: "9999px",
                backgroundColor: "#ECFDF5",
                border: "1px solid #A7F3D0",
                color: "#047857",
                fontSize: "16px",
                fontWeight: 600,
              }}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#047857"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M20 6 9 17l-5-5" />
              </svg>
              <span>100% Verbatim Quote Match</span>
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                padding: "10px 18px",
                borderRadius: "9999px",
                backgroundColor: "#FFFBEB",
                border: "1px solid #FCD34D",
                color: "#B45309",
                fontSize: "16px",
                fontWeight: 600,
              }}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#B45309"
                strokeWidth="2.3"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
                <path d="M12 9v4" />
                <path d="M12 17h.01" />
              </svg>
              <span>INCOSE Ambiguity Linter</span>
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "8px",
                padding: "10px 18px",
                borderRadius: "9999px",
                backgroundColor: "#FFF1F2",
                border: "1px dashed #FDA4AF",
                color: "#BE123C",
                fontSize: "16px",
                fontWeight: 600,
              }}
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="#BE123C"
                strokeWidth="2.3"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <circle cx="12" cy="12" r="10" />
                <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
                <path d="M12 17h.01" />
              </svg>
              <span>Missing Locked to TBC</span>
            </div>
          </div>

          <div
            style={{
              fontSize: "16px",
              fontWeight: 600,
              color: "#6C7078",
            }}
          >
            briefready-hazel-sigma.vercel.app
          </div>
        </div>
      </div>
    ),
    {
      ...size,
    },
  );
}
