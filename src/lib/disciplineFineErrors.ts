// Kode error RPC denda (0038) → kunci i18n disciplineFine.errors.*.

const KNOWN = [
  "SLIP_TIDAK_DITEMUKAN", "SLIP_BELUM_TERBIT", "KEJADIAN_TANPA_DENDA", "KEBERATAN_SUDAH_DIAJUKAN",
  "HANYA_ADMIN", "CATATAN_WAJIB", "KEBERATAN_TIDAK_MENUNGGU", "KATEGORI_TIDAK_DIKENAL",
] as const;

export function translateFineError(message: string | null | undefined): { key: string; values?: Record<string, string | number> } {
  const msg = message ?? "";
  const late = msg.match(/BATAS_KEBERATAN_LEWAT_(\d+)/);
  if (late) return { key: "disciplineFine.errors.BATAS_KEBERATAN_LEWAT", values: { days: Number(late[1]) } };
  const code = KNOWN.find((c) => msg.includes(c));
  if (code) return { key: `disciplineFine.errors.${code}` };
  if (/reason_check|char_length/.test(msg)) return { key: "disciplineFine.errors.ALASAN_PENDEK" };
  return { key: "disciplineFine.errors.raw", values: { message: msg } };
}
