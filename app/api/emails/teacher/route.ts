import { createClient } from "@supabase/supabase-js";
import { supabaseConfig } from "@/lib/config";
import { sendEmail, teacherInviteEmail } from "@/lib/email";

// La escuela invita a un profesor a su cabinet. Se lee con la sesión de quien llama:
// solo el equipo de la escuela ve teacher_access, así que nadie más puede enviarlo.
export async function POST(request: Request) {
  const token = request.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "");
  const { teacher } = (await request.json().catch(() => ({}))) as {
    teacher?: string;
  };
  const cfg = supabaseConfig();
  if (!token || !teacher || !cfg)
    return Response.json({ sent: 0, reason: "bad_request" }, { status: 400 });
  const sb = createClient(cfg.url, cfg.key, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: a } = await sb
    .from("teacher_access")
    .select("email, studio_id, teachers(name)")
    .eq("teacher_id", teacher)
    .maybeSingle();
  if (!a)
    return Response.json({ sent: 0, reason: "not_found" }, { status: 404 });
  const { data: staff } = await sb.rpc("is_studio_staff", { sid: a.studio_id });
  if (!staff)
    return Response.json({ sent: 0, reason: "not_allowed" }, { status: 403 });
  const { data: st } = await sb
    .from("studios")
    .select("name, slug, accent_color, logo_url, contact_email")
    .eq("id", a.studio_id)
    .maybeSingle();
  if (!st)
    return Response.json({ sent: 0, reason: "not_found" }, { status: 404 });
  const t = (Array.isArray(a.teachers) ? a.teachers[0] : a.teachers) as {
    name: string;
  } | null;
  const origin = new URL(request.url).origin;
  const mail = teacherInviteEmail(st, {
    name: t?.name ?? "",
    email: a.email as string,
    url: `${origin}/admin/${st.slug}?email=${encodeURIComponent(a.email as string)}`,
  });
  const r = await sendEmail({
    to: a.email as string,
    ...mail,
    fromName: st.name as string,
    replyTo: st.contact_email as string | null,
  });
  return Response.json({ sent: r.sent ? 1 : 0, reason: r.reason });
}
