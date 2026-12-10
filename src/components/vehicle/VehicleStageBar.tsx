import { BOOKING_STAGES, getBookingStageIndex } from "@/lib/vehicleHandover";

/** Garis kemajuan peminjaman: Diajukan → Disetujui → Kunci diambil → Dikembalikan → Selesai. */
export const VehicleStageBar = ({ status }: { status: string }) => {
  const reached = getBookingStageIndex(status);
  if (reached < 0) return null;
  return (
    <div aria-label={`Tahap ${reached + 1} dari ${BOOKING_STAGES.length}: ${BOOKING_STAGES[reached]}`}>
      <div className="flex gap-1">
        {BOOKING_STAGES.map((stage, i) => (
          <div key={stage} className={`h-1.5 flex-1 rounded-full ${i <= reached ? "bg-primary" : "bg-muted"}`} />
        ))}
      </div>
      <div className="mt-1 flex justify-between gap-1 text-[10px] leading-tight text-muted-foreground">
        {BOOKING_STAGES.map((stage, i) => (
          <span key={stage} className={`flex-1 text-center ${i === reached ? "font-semibold text-foreground" : ""}`}>
            {stage}
          </span>
        ))}
      </div>
    </div>
  );
};
