// Edge Function: vehicle-photo-cleanup
// Modul Kendaraan (Peminjaman Mobil GA) — cron harian.
// Menghapus foto pickup/return (bucket vehicle-photos) dan baris vehicle_photos
// yang lebih tua dari 365 hari (retensi dokumentasi kendaraan).

import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { corsHeaders } from 'npm:@supabase/supabase-js@2.120.0/cors';
import { authenticateCronRequest } from '../_shared/cron-auth.ts';

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const RETENTION_DAYS = 365;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const denied = authenticateCronRequest(req);
  if (denied) return denied;

  try {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw new Error("Missing configuration");
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    const cutoffIso = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();

    const { data: expiredPhotos, error: selectError } = await supabase
      .from("vehicle_photos")
      .select("id, storage_path")
      .lt("taken_at", cutoffIso);
    if (selectError) throw selectError;

    const rows = expiredPhotos || [];
    if (rows.length === 0) {
      return new Response(
        JSON.stringify({ success: true, deleted: 0 }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    const paths = rows.map((r) => r.storage_path);
    const { error: storageError } = await supabase.storage.from("vehicle-photos").remove(paths);
    if (storageError) console.error("vehicle-photo-cleanup storage removal error:", storageError);

    const { error: deleteError } = await supabase
      .from("vehicle_photos")
      .delete()
      .in("id", rows.map((r) => r.id));
    if (deleteError) throw deleteError;

    return new Response(
      JSON.stringify({ success: true, deleted: rows.length }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("vehicle-photo-cleanup error:", error);
    return new Response(
      JSON.stringify({ success: false, error: "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
