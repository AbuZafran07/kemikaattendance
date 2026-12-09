export interface TerOverlapInput {
  kategori_ptkp: string;
  bruto_min: number;
  bruto_max: number;
}

/**
 * Peringatan lunak (tidak memblokir apa pun): dua lapis dalam kategori PTKP yang
 * sama beririsan LEBIH dari satu titik batas yang sama. Beririsan tepat di satu
 * titik batas (bruto_max lapis A == bruto_min lapis B) itu WAJAR — hanya laporkan
 * saat bruto_max lapis sebelumnya melewati bruto_min lapis berikutnya.
 */
export function findTerOverlapWarnings(allRates: TerOverlapInput[]): string[] {
  const byCategory = new Map<string, TerOverlapInput[]>();
  for (const r of allRates) {
    const list = byCategory.get(r.kategori_ptkp) || [];
    list.push(r);
    byCategory.set(r.kategori_ptkp, list);
  }
  const warnings: string[] = [];
  for (const [cat, list] of byCategory) {
    const sorted = [...list].sort((a, b) => a.bruto_min - b.bruto_min || a.bruto_max - b.bruto_max);
    for (let i = 0; i < sorted.length - 1; i++) {
      const cur = sorted[i], next = sorted[i + 1];
      if (cur.bruto_max > next.bruto_min) {
        warnings.push(
          `${cat}: lapis Rp${cur.bruto_min.toLocaleString("id-ID")}–Rp${cur.bruto_max.toLocaleString("id-ID")} beririsan dengan Rp${next.bruto_min.toLocaleString("id-ID")}–Rp${next.bruto_max.toLocaleString("id-ID")} lebih dari satu titik batas`
        );
      }
    }
  }
  return warnings;
}
