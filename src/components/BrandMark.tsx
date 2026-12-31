import { ShieldCheck } from "lucide-react";

interface BrandMarkProps {
  showSubtitle?: boolean;
}

export function BrandMark({ showSubtitle = false }: BrandMarkProps) {
  return (
    <div className="flex items-center gap-2.5">
      <span
        className="relative isolate flex h-8 w-8 items-center justify-center overflow-hidden rounded-[10px] border border-white/18 bg-gradient-to-b from-[#262A31] via-[#15171B] to-[#0D0F12] text-white shadow-[0_2px_6px_rgba(20,21,23,0.22),0_8px_18px_-8px_rgba(20,21,23,0.52),inset_0_1px_0.5px_rgba(255,255,255,0.32),inset_0_-1px_1px_rgba(0,0,0,0.5)]"
        aria-hidden="true"
      >
        {/* Top optical specular hairline */}
        <span className="pointer-events-none absolute inset-x-1 top-0 h-px bg-gradient-to-r from-transparent via-white/55 to-transparent" />
        {/* Sunlit emerald internal caustic glow */}
        <span className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_65%,rgba(16,185,129,0.36),transparent_68%)]" />
        <ShieldCheck className="relative z-10 h-4 w-4 text-emerald-300 drop-shadow-[0_0_8px_rgba(52,211,153,0.6)]" />
      </span>

      <div className="flex items-center gap-2">
        <span className="text-[15px] font-bold tracking-[-0.02em] text-ink-primary">
          BriefReady
        </span>
        {showSubtitle && (
          <span className="hidden items-center rounded-full border border-obsidian/10 bg-white/76 px-2.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-[0.11em] text-ink-secondary shadow-[0_1px_2px_rgba(20,21,23,0.04),inset_0_1px_0_rgba(255,255,255,0.92)] backdrop-blur-md sm:inline-flex">
            Assumption Firewall
          </span>
        )}
      </div>
    </div>
  );
}
