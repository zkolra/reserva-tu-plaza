import { getSupabase } from "./supabase";

export type RentRoom = {
  id: string;
  name: string;
  capacity: number | null;
  description: string | null;
  rent_price_cents: number;
  // Migración 0029 (si falta: sin fotos y con el horario general)
  photos: string[];
  plan_url: string | null;
  size_m2: number | null;
  rent_open: string | null;
  rent_close: string | null;
  rent_days: number[] | null;
  // Migración 0030: horario semanal por días
  rent_hours: RentHours | null;
};
export type RentHours = { d: number[]; from: string; to: string }[];
export type RentStudio = {
  id: string;
  name: string;
  slug: string;
  currency: string;
  timezone: string;
  accent_color: string;
  logo_url: string | null;
  rent_open: string;
  rent_close: string;
  rent_min_minutes: number;
  rent_requires_confirmation: boolean;
  rent_rules: string | null;
};
export type RentData = {
  studio: RentStudio;
  enabled: boolean;
  rooms: RentRoom[];
};
export type Busy = { starts_at: string; ends_at: string; kind: string };

/** Lo público para la página de alquiler de salas. null si falta la migración 0027. */
export async function loadRooms(slug: string): Promise<RentData | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const { data: studio } = await sb
    .from("studios")
    .select(
      "id, name, slug, currency, timezone, accent_color, logo_url, rent_open, rent_close, rent_min_minutes, rent_requires_confirmation, rent_rules",
    )
    .eq("slug", slug)
    .maybeSingle();
  if (!studio) return null;
  const [m, r] = await Promise.all([
    sb
      .from("studio_modules")
      .select("enabled")
      .eq("studio_id", studio.id)
      .eq("module", "room_rental")
      .maybeSingle(),
    sb
      .from("rooms")
      .select("id, name, capacity, description, rent_price_cents")
      .eq("studio_id", studio.id)
      .eq("rentable", true)
      .order("sort")
      .order("name"),
  ]);
  const rooms = ((r.data ?? []) as RentRoom[]).map((x) => ({
    ...x,
    photos: [] as string[],
    plan_url: null,
    size_m2: null,
    rent_open: null,
    rent_close: null,
    rent_days: null,
    rent_hours: null,
  })) as RentRoom[];
  const extra = await sb
    .from("rooms")
    .select("id, photos, plan_url, size_m2, rent_open, rent_close, rent_days")
    .eq("studio_id", studio.id)
    .eq("rentable", true);
  if (!extra.error)
    for (const x of extra.data ?? [])
      Object.assign(rooms.find((y) => y.id === x.id) ?? {}, x);
  const hours = await sb
    .from("rooms")
    .select("id, rent_hours")
    .eq("studio_id", studio.id)
    .eq("rentable", true);
  if (!hours.error)
    for (const x of hours.data ?? [])
      Object.assign(rooms.find((y) => y.id === x.id) ?? {}, x);
  return {
    studio: {
      ...studio,
      timezone: studio.timezone || "Europe/Madrid",
    } as RentStudio,
    enabled: !!m.data?.enabled,
    rooms,
  };
}

export const hm = (t: string) => t.slice(0, 5);
export const toMin = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};
export const fromMin = (n: number) =>
  `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
export function durationLabel(min: number) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h} h${m ? ` ${m} min` : ""}` : `${m} min`;
}

/** Día de la semana ISO (1 = lunes … 7 = domingo) de una fecha AAAA-MM-DD. */
export const isoDow = (d: string) =>
  new Date(`${d}T12:00:00Z`).getUTCDay() || 7;

/** Franjas en las que se alquila la sala ese día (minutos locales). */
export function roomIntervals(
  room: RentRoom,
  studio: { rent_open: string; rent_close: string },
  date: string,
) {
  const dow = isoDow(date);
  if (room.rent_hours?.length)
    return room.rent_hours
      .filter((h) => h.d.includes(dow))
      .map((h) => ({ from: toMin(h.from), to: toMin(h.to) }));
  if (room.rent_days?.length && !room.rent_days.includes(dow)) return [];
  return [
    {
      from: toMin(room.rent_open ?? studio.rent_open),
      to: toMin(room.rent_close ?? studio.rent_close),
    },
  ];
}

const DAY_LETTERS = ["L", "M", "X", "J", "V", "S", "D"];
/** «L, X 9:00–19:00 · M, J, V, S, D 9:00–16:00» */
export function hoursSummary(
  room: RentRoom,
  studio: { rent_open: string; rent_close: string },
) {
  const rows = room.rent_hours?.length
    ? room.rent_hours
    : [
        {
          d: room.rent_days?.length ? room.rent_days : [1, 2, 3, 4, 5, 6, 7],
          from: hm(room.rent_open ?? studio.rent_open),
          to: hm(room.rent_close ?? studio.rent_close),
        },
      ];
  return rows
    .map((h) => {
      const days =
        h.d.length === 7
          ? "Todos los días"
          : [...h.d]
              .sort()
              .map((x) => DAY_LETTERS[x - 1])
              .join(", ");
      return `${days} ${h.from.replace(/^0/, "")}–${h.to.replace(/^0/, "")}`;
    })
    .join(" · ");
}

/** Avisa por email / push de un cambio en una reserva de sala (no bloquea si falla). */
export async function notifyRoom(
  sb: {
    auth: {
      getSession: () => Promise<{
        data: { session: { access_token: string } | null };
      }>;
    };
  },
  booking: string,
  event:
    "requested" | "client_cancelled" | "school_confirmed" | "school_cancelled",
  wasPending = false,
) {
  try {
    const { data } = await sb.auth.getSession();
    await fetch("/api/emails/room", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${data.session?.access_token ?? ""}`,
      },
      body: JSON.stringify({ booking, event, wasPending }),
    });
  } catch {}
}
