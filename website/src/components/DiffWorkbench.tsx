import type { ProFeatureDetail } from "../data/catalog";
import { DiffCheckerSurface } from "./DiffCheckerSurface";

interface DiffWorkbenchProps {
  onOpenPro: (feature: ProFeatureDetail["id"]) => void;
  onOpenStandalone?: () => void;
}

export function DiffWorkbench({ onOpenPro, onOpenStandalone }: DiffWorkbenchProps) {
  return (
    <section id="workbench" aria-label="Interactive Diff Workbench" className="relative">
      <DiffCheckerSurface
        variant="embedded"
        onOpenPro={onOpenPro}
        onOpenStandalone={onOpenStandalone}
      />
    </section>
  );
}
