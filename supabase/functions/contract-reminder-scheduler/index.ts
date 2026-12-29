// Edge Function: contract-reminder-scheduler
// Pengingat akhir kontrak PKWT. Jadwal (H-30 / H-7) dibaca dari parameter kebijakan
// contract.reminder_days lewat RPC public.send_contract_reminders (migrasi 0035), yang juga:
//   - mencatat contract_reminders_log (dedup per karyawan + tanggal berakhir + jenis),
//   - membuat notifikasi in-app (event_key unik) untuk HR/admin, atasan (profiles.reports_to),
//     dan karyawan pada H terkecil (pemberitahuan 7 hari sebelum kontrak berakhir),
//   - tidak memproses akun super admin.
// Fungsi ini lalu mengirim email untuk pengingat yang BARU dibuat. Push ke HP dikirim oleh
// antrean attendance_notifications yang sudah ada. Dijadwalkan harian.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");

async function sendEmail(to: string[], subject: string, html: string) {
  if (!RESEND_API_KEY || to.length === 0) return false;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${RESEND_API_KEY}`,
      },
      body: JSON.stringify({
        from: "Kemika HRIS <onboarding@resend.dev>",
        to,
        subject,
        html,
      }),
    });
    return res.ok;
  } catch (e) {
    console.error("Email error:", e);
    return false;
  }
}

const escapeHtml = (v: unknown) =>
  String(v ?? "-").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const row = (label: string, value: unknown) =>
  `<tr><td style="padding:6px;border:1px solid #ddd;"><b>${label}</b></td><td style="padding:6px;border:1px solid #ddd;">${escapeHtml(value)}</td></tr>`;

interface ReminderRow {
  employee_id: string;
  contract_end_date: string;
  reminder_type: string;
  days_left: number;
  notify_employee: boolean;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

  const { data: reminders, error } = await supabase.rpc("send_contract_reminders");
  if (error) {
    console.error("send_contract_reminders error:", error);
    return new Response(JSON.stringify({ success: false, error: error.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
  const created = (reminders || []) as ReminderRow[];
  if (created.length === 0) {
    return new Response(JSON.stringify({ success: true, processed: 0 }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  // Penerima email HR/admin.
  const { data: adminRoles } = await supabase.from("user_roles").select("user_id").in("role", ["admin", "hr"]);
  const adminIds = [...new Set((adminRoles || []).map((r: { user_id: string }) => r.user_id))];
  const { data: adminProfiles } = await supabase
    .from("profiles")
    .select("id, email")
    .in("id", adminIds.length ? adminIds : ["00000000-0000-0000-0000-000000000000"]);
  const adminEmails = (adminProfiles || []).map((p: { email: string | null }) => p.email).filter(Boolean) as string[];

  const employeeIds = [...new Set(created.map((r) => r.employee_id))];
  const { data: employees } = await supabase
    .from("profiles")
    .select("id, full_name, nik, jabatan, departemen, email, contract_number, reports_to")
    .in("id", employeeIds);
  const empMap = new Map((employees || []).map((e: any) => [e.id, e]));
  const bossIds = [...new Set((employees || []).map((e: any) => e.reports_to).filter(Boolean))] as string[];
  const { data: bosses } = bossIds.length
    ? await supabase.from("profiles").select("id, email").in("id", bossIds)
    : { data: [] };
  const bossEmail = new Map((bosses || []).map((b: any) => [b.id, b.email]));

  const summary: Array<{ type: string; days_left: number; email: boolean; employee_email: boolean }> = [];

  for (const r of created) {
    const emp = empMap.get(r.employee_id);
    if (!emp) continue;
    const title = r.reminder_type === "EXPIRED"
      ? `Kontrak berakhir hari ini: ${emp.full_name}`
      : `Kontrak berakhir ${r.days_left} hari lagi: ${emp.full_name}`;
    const html = `
      <div style="font-family:Arial,sans-serif;max-width:600px;">
        <h2 style="color:#0a4d3c;">${escapeHtml(title)}</h2>
        <p>Karyawan berikut memerlukan keputusan perpanjangan, pengangkatan, atau pengakhiran kontrak:</p>
        <table style="border-collapse:collapse;width:100%;">
          ${row("Nama", emp.full_name)}${row("NIK", emp.nik)}${row("Jabatan", emp.jabatan)}
          ${row("Departemen", emp.departemen)}${row("No. Kontrak", emp.contract_number)}${row("Tgl Berakhir", r.contract_end_date)}
        </table>
        <p style="margin-top:16px;color:#555;">Notifikasi otomatis dari Kemika HRIS.</p>
      </div>`;
    const recipients = [...new Set([...adminEmails, bossEmail.get(emp.reports_to)].filter(Boolean))] as string[];
    const emailOk = await sendEmail(recipients, title, html);

    let employeeOk = false;
    if (r.notify_employee && emp.email) {
      const empTitle = "Pemberitahuan berakhirnya kontrak kerja";
      const empHtml = `
        <div style="font-family:Arial,sans-serif;max-width:600px;">
          <h2 style="color:#0a4d3c;">${empTitle}</h2>
          <p>Halo ${escapeHtml(emp.full_name)},</p>
          <p>Kontrak kerja Anda (No. ${escapeHtml(emp.contract_number)}) berakhir ${escapeHtml(r.contract_end_date)}.
             HR akan menghubungi Anda mengenai kelanjutan kontrak.</p>
          <p style="margin-top:16px;color:#555;">Notifikasi otomatis dari Kemika HRIS.</p>
        </div>`;
      employeeOk = await sendEmail([emp.email], empTitle, empHtml);
    }

    await supabase
      .from("contract_reminders_log")
      .update({
        channels: { in_app: true, email: emailOk, employee_email: employeeOk },
        recipients: { admin_ids: adminIds, emails: recipients },
      })
      .eq("employee_id", r.employee_id)
      .eq("contract_end_date", r.contract_end_date)
      .eq("reminder_type", r.reminder_type);

    summary.push({ type: r.reminder_type, days_left: r.days_left, email: emailOk, employee_email: employeeOk });
  }

  return new Response(
    JSON.stringify({ success: true, processed: summary.length, summary }),
    { headers: { ...corsHeaders, "Content-Type": "application/json" } },
  );
});
