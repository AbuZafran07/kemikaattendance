// Edge Function: vehicle-reminders
// Modul Kendaraan (Peminjaman Mobil GA) — cron berkala (disarankan tiap 15-30 menit).
// Mengambil kandidat pengingat dari vehicle_due_reminders() (lihat 0022_vehicle_booking.sql)
// dan menyisipkannya ke attendance_notifications. Dedup/pengulangan sepenuhnya
// ditangani oleh event_key yang sudah dihitung di RPC (lihat unique index (user_id,
// event_key)) — function ini tidak melacak status terkirim sendiri.

import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { corsHeaders } from 'npm:@supabase/supabase-js@2.120.0/cors';
import { authenticateCronRequest } from '../_shared/cron-auth.ts';

const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

interface ReminderRow {
  user_id: string;
  notif_type: string;
  title: string;
  message: string;
  related_id: string | null;
  event_key: string;
}

// Titik perluasan untuk notifikasi mendesak via WhatsApp/kanal lain di masa depan.
// Saat ini tidak melakukan apa-apa selain dicatat.
const sendUrgent = async (_row: ReminderRow) => {
  // TODO: integrasi WhatsApp untuk vehicle_return_overdue_critical, dsb.
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const denied = authenticateCronRequest(req);
  if (denied) return denied;

  try {
    if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) throw new Error("Missing configuration");
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    const { data: reminders, error: reminderError } = await supabase.rpc("vehicle_due_reminders");
    if (reminderError) throw reminderError;
    const rows = (reminders as ReminderRow[]) || [];

    // send_vehicle_reminders() melakukan INSERT ... ON CONFLICT (user_id, event_key)
    // WHERE event_key IS NOT NULL DO NOTHING di dalam database (lihat 0022_vehicle_booking.sql) —
    // ini wajib, karena index unik dedup-nya bersifat partial dan tidak bisa dijadikan
    // target ON CONFLICT dari .upsert() client PostgREST.
    const { data: insertedCount, error: insertError } = await supabase.rpc("send_vehicle_reminders");
    if (insertError) throw insertError;
    const inserted = (insertedCount as number) || 0;

    for (const r of rows.filter((row) => row.notif_type === "vehicle_return_overdue_critical")) {
      await sendUrgent(r);
    }

    return new Response(
      JSON.stringify({ success: true, candidates: rows.length, inserted }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("vehicle-reminders error:", error);
    return new Response(
      JSON.stringify({ success: false, error: "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
