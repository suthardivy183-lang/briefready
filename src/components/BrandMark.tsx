import { ShieldCheck } from "lucide-react";

interface BrandMarkProps {
  showSubtitle?: boolean;
}

export function BrandMark({ showSubtitle = false }: BrandMarkProps) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-obsidian/10 bg-obsidian text-white shadow-2xs">
        <ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
      </span>
      <div className="flex items-baseline gap-2">
        <span className="text-[15px] font-bold tracking-tight text-ink-primary">
          BriefReady
        </span>
        {showSubtitle && (
          <span className="hidden rounded-full border border-border-subtle bg-surface px-2 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-ink-muted sm:inline-block">
            Assumption Firewall
          </span>
        )}
      </div>
    </div>
  );
}
