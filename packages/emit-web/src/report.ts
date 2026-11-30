/**
 * Conversion report: for every layer, how it was converted and why.
 *
 * Categories
 * - native:       real HTML/CSS reproduces the layer as designed
 * - svg:          reproduced with inline SVG (paths, complex shapes)
 * - raster:       an image — either the layer *is* pixels, or a fallback render was used
 * - approximated: converted, but something was dropped or approximated (see reasons)
 * - unsupported:  not reproduced at all yet (see reasons)
 */
export type ReportCategory = 'native' | 'svg' | 'raster' | 'approximated' | 'unsupported';

export interface ReportEntry {
  id: string;
  name: string;
  type: string;
  path: string[];
  category: ReportCategory;
  /** why the layer is not fully exact (machine-readable codes) */
  reasons: string[];
  /** informational facts that don't reduce fidelity much (e.g. estimated font metrics) */
  notes: string[];
  visible: boolean;
}

export interface ConversionReport {
  document: string;
  width: number;
  height: number;
  warnings: string[];
  counts: Record<ReportCategory, number>;
  entries: ReportEntry[];
}

const LABELS: Record<ReportCategory, string> = {
  native: 'Native HTML/CSS',
  svg: 'SVG',
  raster: 'Raster image',
  approximated: 'Approximated',
  unsupported: 'Not converted',
};

export function categoryLabel(c: ReportCategory): string {
  return LABELS[c];
}

/** Plain-text summary, e.g. for a CLI. */
export function formatReport(r: ConversionReport): string {
  const lines = [`${r.document} (${r.width}×${r.height})`];
  for (const c of Object.keys(LABELS) as ReportCategory[]) lines.push(`  ${LABELS[c].padEnd(16)} ${r.counts[c]}`);
  for (const w of r.warnings) lines.push(`  ! ${w}`);
  for (const e of r.entries) {
    if (e.category === 'native' && !e.notes.length) continue;
    const detail = [...e.reasons, ...e.notes].join(', ');
    lines.push(`  - ${e.path.join(' / ')} [${e.category}]${detail ? `: ${detail}` : ''}`);
  }
  return lines.join('\n');
}
