import { createClient } from "@supabase/supabase-js";
import { supabaseConfig } from "@/lib/config";
import {
  roomCancelledEmail,
  roomConfirmedEmail,
  roomRequestedEmail,
  roomSchoolEmail,
  sendEmailBatch,
  type RoomMail,
} from "@/lib/email";
import { formatPrice } from "@/lib/pricing";
import { sendPush, type PushSub } from "@/lib/push";

type Event =
  "requested" | "client_cancelled" | "school_confirmed" | "school_cancelled";

// Avisos de alquiler de salas. Todo se lee con la sesión de quien llama y los destinatarios
// salen de la base de datos: el cliente solo puede avisar de SU reserva y la escuela de las suyas.
export async function POST(request: Request) {
  const token = request.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "");
  const { booking, event, wasPending } = (await request
    .json()
    .catch(() => ({}))) as {
    booking?: string;
    event?: Event;
    wasPending?: boolean;
  };
  const cfg = supabaseConfig();
  if (!token || !booking || !event || !cfg)
    return Response.json({ sent: 0, reason: "bad_request" }, { status: 400 });

  const sb = createClient(cfg.url, cfg.key, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: who } = await sb.auth.getUser(token);
  const { data: b } = await sb
    .from("room_bookings")
    .select(
      "id, studio_id, room_id, room_name, starts_at, ends_at, user_id, guest_name, guest_email, guest_phone, purpose, status, price_cents, created_at",
    )
    .eq("id", booking)
    .maybeSingle();
  if (!b)
    return Response.json({ sent: 0, reason: "not_found" }, { status: 404 });

  const { data: st } = await sb
    .from("studios")
    .select(
      "name, slug, accent_color, logo_url, contact_email, timezone, currency, rent_rules",
    )
    .eq("id", b.studio_id)
    .maybeSingle();
  if (!st)
    return Response.json({ sent: 0, reason: "not_found" }, { status: 404 });
  const pay = await sb
    .from("studios")
    .select("rent_payment_info")
    .eq("id", b.studio_id)
    .maybeSingle();
  const paymentInfo = pay.error
    ? null
    : ((pay.data as { rent_payment_info: string | null } | null)
        ?.rent_payment_info ?? null);

  const { data: isStaff } = await sb.rpc("is_studio_staff", {
    sid: b.studio_id,
  });
  const own = !!who.user && who.user.id === b.user_id;
  const fresh =
    Date.now() - new Date(b.created_at as string).getTime() < 10 * 60 * 1000;
  const allowed =
    (event === "requested" &&
      (own || isStaff) &&
      fresh &&
      b.status !== "cancelled") ||
    (event === "client_cancelled" && own && b.status === "cancelled") ||
    (event === "school_confirmed" && isStaff && b.status === "confirmed") ||
    (event === "school_cancelled" && isStaff && b.status === "cancelled");
  if (!allowed)
    return Response.json({ sent: 0, reason: "not_allowed" }, { status: 403 });

  const tz = (st.timezone as string) || "Europe/Madrid";
  const day = new Intl.DateTimeFormat("es-ES", {
    timeZone: tz,
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(b.starts_at));
  const hm = (ts: string) =>
    new Intl.DateTimeFormat("es-ES", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ts));
  const origin = new URL(request.url).origin;
  const mail: RoomMail = {
    name: (b.guest_name as string | null) ?? null,
    room: b.room_name as string,
    whenLabel: `${day} · ${hm(b.starts_at)}–${hm(b.ends_at)}`,
    price: formatPrice(
      b.price_cents as number,
      (st.currency as string) || "EUR",
    ),
    purpose: (b.purpose as string | null) ?? null,
    paymentInfo,
    rules: (st.rent_rules as string | null) ?? null,
    manageUrl: `${origin}/${st.slug}/salas`,
  };
  const studio = {
    name: st.name as string,
    accent_color: st.accent_color as string | null,
    logo_url: st.logo_url as string | null,
    contact_email: st.contact_email as string | null,
  };
  const school = {
    ...mail,
    email: (b.guest_email as string | null) ?? null,
    phone: (b.guest_phone as string | null) ?? null,
    adminUrl: `${origin}/admin/${st.slug}`,
  };

  const out: { to: string; subject: string; html: string }[] = [];
  const client = (b.guest_email as string | null)?.trim();
  if (event === "requested") {
    if (client)
      out.push({
        to: client,
        ...(b.status === "pending"
          ? roomRequestedEmail(studio, mail)
          : roomConfirmedEmail(studio, mail)),
      });
    if (studio.contact_email && !isStaff)
      out.push({
        to: studio.contact_email,
        ...roomSchoolEmail(
          studio,
          school,
          b.status === "pending" ? "requested" : "booked",
        ),
      });
  } else if (event === "client_cancelled") {
    if (studio.contact_email)
      out.push({
        to: studio.contact_email,
        ...roomSchoolEmail(studio, school, "cancelled"),
      });
  } else if (event === "school_confirmed") {
    if (client) out.push({ to: client, ...roomConfirmedEmail(studio, mail) });
  } else if (event === "school_cancelled") {
    if (client)
      out.push({
        to: client,
        ...roomCancelledEmail(studio, mail, !!wasPending),
      });
  }

  // Push al móvil del cliente cuando la escuela responde
  let pushed = 0;
  if (
    (event === "school_confirmed" || event === "school_cancelled") &&
    b.user_id
  ) {
    const { data: subs } = await sb.rpc("room_booking_push_subs", {
      p_booking: b.id,
    });
    const r = await sendPush(
      (subs ?? []) as PushSub[],
      {
        title:
          event === "school_confirmed"
            ? "Reserva de sala confirmada"
            : wasPending
              ? "Solicitud de sala no confirmada"
              : "Reserva de sala cancelada",
        body: `${mail.room} · ${mail.whenLabel}`,
        url: mail.manageUrl,
      },
      sb,
    );
    pushed = r.sent;
  }

  if (out.length === 0)
    return Response.json({ sent: 0, pushed, reason: "nobody" });
  const result = await sendEmailBatch(out, studio.name, studio.contact_email);
  return Response.json({ ...result, pushed });
}
