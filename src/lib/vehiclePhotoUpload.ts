import { supabase } from "@/integrations/supabase/client";
import logger from "@/lib/logger";

export type VehiclePhotoKind =
  | "odometer_awal"
  | "bbm_awal"
  | "odometer_akhir"
  | "bbm_akhir"
  | "kunci_kembali"
  | "kerusakan";

/** Unggah foto peminjaman mobil ke bucket privat vehicle-photos, path {booking_id}/{kind}-{epoch}.jpg. */
export const uploadVehiclePhoto = async (
  photoBlob: Blob,
  bookingId: string,
  kind: VehiclePhotoKind
): Promise<string> => {
  const filename = `${bookingId}/${kind}-${Date.now()}.jpg`;

  const { data, error } = await supabase.storage
    .from("vehicle-photos")
    .upload(filename, photoBlob, { contentType: "image/jpeg", upsert: false });

  if (error) {
    logger.error("Failed to upload vehicle photo:", error);
    throw new Error(`Gagal mengunggah foto: ${error.message}`);
  }

  return data.path;
};

export const getVehiclePhotoUrl = async (photoPath: string): Promise<string | null> => {
  if (!photoPath) return null;
  const { data, error } = await supabase.storage
    .from("vehicle-photos")
    .createSignedUrl(photoPath, 3600);

  if (error) {
    logger.error("Failed to get signed vehicle photo URL:", error);
    return null;
  }
  return data.signedUrl;
};
