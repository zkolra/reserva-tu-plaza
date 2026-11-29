"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import LoginForm from "@/app/admin/LoginForm";
import PasswordBox from "@/components/PasswordBox";
import InstallApp from "@/components/InstallApp";
import PushToggle from "@/components/PushToggle";
import NotificationBell from "@/components/NotificationBell";
import { formatPrice } from "@/lib/pricing";
import { formatDayLong, formatInTz, localDate } from "@/lib/private";
import { notifyRoom } from "@/lib/rooms";
import type { SupabaseConfig } from "@/lib/useAccount";
import { useSession } from "@/lib/useSession";

export type AccountStudio = {
  id: string;
  name: string;
  slug: string;
  currency: string;
  timezone: string | null;
  cancel_hours: number;
  renewal_mode: "auto" | "manual" | "choice";
};

type Membership = {
  id: string;
  status: string;
  starts_on: string;
  ends_on: string | null;
  auto_renew: boolean;
  payment_method?: string | null;
  period_cents?: number | null;
  period_sessions?: number | null;
  enrollment_fee_cents: number;
  plans: { name: string; price_cents: number } | null;
  membership_series: {
    series_id: string;
    role: string;
    class_series: {
      name: string;
      level: string | null;
      weekday: number;
      start_time: string;
      rooms: { name: string } | null;
    } | null;
  }[];
};
type Att = {
  class_date: string;
  present: boolean | null;
  class_series: { name: string; start_time: string } | null;
};
type Trial = {
  id: string;
  class_date: string;
  status: string;
  class_series: { name: string; start_time: string } | null;
};
type PrivateB = {
  id: string;
  option_name: string;
  starts_at: string;
  status: string;
  meeting_url: string | null;
  price_cents: number;
};

const DAYS = [
  "Lunes",
  "Martes",
  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
  "Domingo",
];
const hhmm = (t: string) => t.slice(0, 5);
const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
const ROLE: Record<string, string> = { leader: "Leader", follower: "Follower" };
const day = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("es-ES", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
};

const PAID_AT_SCHOOL: Record<string, string> = {
  cash: "efectivo",
  transfer: "transferencia",
  other: "otro pago",
};

export default function StudentAccount({
  studio,
  cfg,
}: {
  studio: AccountStudio;
  cfg: SupabaseConfig;
}) {
  const { sb, userId, email, ready } = useSession(cfg);
  const tz = studio.timezone || "Europe/Madrid";
  // El email de bienvenida trae ?email=… : así sabemos para quién es el enlace
  const [invited, setInvited] = useState("");
  useEffect(() => {
    setInvited(
      (new URLSearchParams(window.location.search).get("email") ?? "")
        .trim()
        .toLowerCase(),
    );
  }, []);

  const [memberships, setMemberships] = useState<Membership[] | null>(null);
  const [trial, setTrial] = useState<Trial | null>(null);
  const [privates, setPrivates] = useState<PrivateB[]>([]);
  const [attendance, setAttendance] = useState<Att[]>([]);
  const [payments, setPayments] = useState<
    {
      id: string;
      membership_id: string;
      period_start: string;
      period_end: string | null;
      amount_cents: number;
      status: string;
    }[]
  >([]);
  const [rsvp, setRsvp] = useState<Record<string, boolean>>({});
  type Absence = {
    id: string;
    series_id: string;
    class_date: string;
    recoverable: boolean;
    recover_until: string | null;
    used_series: string | null;
    used_date: string | null;
    orig: { name: string; level: string | null; start_time: string } | null;
    used: { name: string; level: string | null; start_time: string } | null;
  };
  const [mods, setMods] = useState<Record<string, boolean>>({});
  const [rules, setRules] = useState<{ hours: number; days: number }>({
    hours: 23,
    days: 7,
  });
  const [absences, setAbsences] = useState<Absence[]>([]);
  const [roomBookings, setRoomBookings] = useState<
    {
      id: string;
      room_name: string;
      starts_at: string;
      ends_at: string;
      status: string;
      price_cents: number;
    }[]
  >([]);
  const [both, setBothState] = useState(false);
  const [pending, setPending] = useState<{
    from: string;
    names: string[];
  } | null>(null);
  const [options, setOptions] = useState<
    Record<
      string,
      | {
          series_id: string;
          class_date: string;
          name: string;
          level: string | null;
          start_time: string;
          room: string | null;
          free: number;
        }[]
      | null
    >
  >({});
  const [cancels, setCancels] = useState<
    {
      series_id: string | null;
      date_from: string;
      date_to: string;
      reason: string | null;
    }[]
  >([]);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!sb || !userId) return;
    const [m, t, p, prof] = await Promise.all([
      sb
        .from("memberships")
        .select(
          "id, status, starts_on, ends_on, auto_renew, payment_method, enrollment_fee_cents, plans(name, price_cents), membership_series(series_id, role, class_series(name, level, weekday, start_time, rooms(name)))",
        )
        .eq("studio_id", studio.id)
        .eq("user_id", userId)
        .order("created_at", { ascending: false }),
      sb
        .from("trial_bookings")
        .select("id, class_date, status, class_series(name, start_time)")
        .eq("studio_id", studio.id)
        .eq("user_id", userId)
        .maybeSingle(),
      sb
        .from("private_bookings")
        .select("id, option_name, starts_at, status, meeting_url, price_cents")
        .eq("studio_id", studio.id)
        .eq("user_id", userId)
        .neq("status", "cancelled")
        .order("starts_at", { ascending: false })
        .limit(30),
      sb
        .from("profiles")
        .select("full_name, phone")
        .eq("user_id", userId)
        .maybeSingle(),
    ]);
    const cx = await sb
      .from("class_cancellations")
      .select("series_id, date_from, date_to, reason")
      .eq("studio_id", studio.id)
      .gte("date_to", localDate(tz, 0));
    setCancels(cx.data ?? []);
    const rv = await sb
      .from("class_rsvp")
      .select("series_id, class_date, going")
      .eq("user_id", userId)
      .gte("class_date", localDate(tz, 0));
    if (!rv.error)
      setRsvp(
        Object.fromEntries(
          (rv.data ?? []).map((x) => [
            `${x.series_id}|${x.class_date}`,
            x.going as boolean,
          ]),
        ),
      );
    // Módulos, reglas de recuperación, ausencias y «Ambos» (migración 0026; si falta, se ignora)
    const [md, rl, ab] = await Promise.all([
      sb
        .from("studio_modules")
        .select("module, enabled")
        .eq("studio_id", studio.id),
      sb
        .from("studios")
        .select("recover_notice_hours, recover_window_days")
        .eq("id", studio.id)
        .maybeSingle(),
      sb
        .from("class_absences")
        .select(
          "id, series_id, class_date, recoverable, recover_until, used_series, used_date, orig:class_series!class_absences_series_id_fkey(name, level, start_time), used:class_series!class_absences_used_series_fkey(name, level, start_time)",
        )
        .eq("user_id", userId)
        .gte("class_date", localDate(tz, -14))
        .order("class_date"),
    ]);
    setMods(
      Object.fromEntries(
        (md.data ?? []).map((x) => [x.module, x.enabled as boolean]),
      ),
    );
    if (!rl.error && rl.data)
      setRules({
        hours: rl.data.recover_notice_hours,
        days: rl.data.recover_window_days,
      });
    setAbsences(ab.error ? [] : ((ab.data ?? []) as unknown as Absence[]));
    // Reservas de sala (módulo de alquiler, migración 0027)
    const { data: me } = await sb.auth.getUser();
    const rb = await sb
      .from("room_bookings")
      .select("id, room_name, starts_at, ends_at, status, price_cents")
      .eq("studio_id", studio.id)
      .eq("user_id", me.user?.id ?? "")
      .neq("status", "cancelled")
      .gte("ends_at", new Date().toISOString())
      .order("starts_at");
    setRoomBookings(rb.error ? [] : ((rb.data ?? []) as typeof roomBookings));
    // Solo la asistencia propia (el personal de la escuela podría ver la de todos)
    const myIds = ((m.data ?? []) as { id: string }[]).map((x) => x.id);
    const a = await sb
      .from("class_attendance")
      .select("class_date, present, class_series(name, start_time)")
      .eq("studio_id", studio.id)
      .not("present", "is", null)
      .or(
        myIds.length
          ? `user_id.eq.${userId},membership_id.in.(${myIds.join(",")})`
          : `user_id.eq.${userId}`,
      )
      .order("class_date", { ascending: false })
      .limit(200);
    setAttendance((a.data ?? []) as unknown as Att[]);
    const firstError = [m, t, p].find((r) => r.error)?.error;
    if (firstError) setError(firstError.message);
    const list = (m.data ?? []) as unknown as Membership[];
    // Precio del primer mes (migración 0021); si aún no existe, se ignora
    if (list.length) {
      const extra = await sb
        .from("memberships")
        .select("id, period_cents, period_sessions")
        .in(
          "id",
          list.map((x) => x.id),
        );
      if (!extra.error)
        for (const e of extra.data ?? [])
          Object.assign(list.find((x) => x.id === e.id) ?? {}, e);
    }
    setMemberships(list);
    const act = list.find((x) => x.status === "active");
    if (act) {
      const b = await sb
        .from("memberships")
        .select("both_roles")
        .eq("id", act.id)
        .maybeSingle();
      setBothState(
        !b.error && !!(b.data as { both_roles?: boolean } | null)?.both_roles,
      );
      // Cambio de clases programado (migración 0028)
      const c = await sb
        .from("memberships")
        .select("next_series, change_from")
        .eq("id", act.id)
        .maybeSingle();
      const nx = c.error
        ? null
        : (c.data as {
            next_series: string[] | null;
            change_from: string | null;
          } | null);
      if (nx?.next_series && nx.change_from) {
        const { data: cs } = await sb
          .from("class_series")
          .select("id, name, weekday, start_time")
          .in("id", nx.next_series);
        setPending({
          from: nx.change_from,
          names: (cs ?? [])
            .sort(
              (a, b) =>
                a.weekday - b.weekday ||
                String(a.start_time).localeCompare(String(b.start_time)),
            )
            .map(
              (x) =>
                `${x.name} · ${DAYS.at(x.weekday - 1)} ${hhmm(x.start_time)}`,
            ),
        });
      } else setPending(null);
    }
    // Pagos (migración 0022); si aún no existe, se ignora
    if (list.length) {
      const pays = await sb
        .from("membership_payments")
        .select(
          "id, membership_id, period_start, period_end, amount_cents, status",
        )
        .in(
          "membership_id",
          list.map((x) => x.id),
        )
        .order("period_start");
      setPayments(pays.error ? [] : (pays.data ?? []));
    }
    setTrial((t.data as unknown as Trial) ?? null);
    setPrivates((p.data ?? []) as PrivateB[]);
    setName(prof.data?.full_name ?? "");
    setPhone(prof.data?.phone ?? "");
  }, [sb, userId, studio.id, tz]);

  useEffect(() => {
    load();
  }, [load]);

  function flash(text: string) {
    setMsg(text);
    setTimeout(() => setMsg(null), 3000);
  }

  async function call(
    fn: string,
    args: Record<string, unknown>,
    ok: string,
    confirmText?: string,
  ) {
    if (!sb) return;
    if (confirmText && !window.confirm(confirmText)) return;
    setError(null);
    const { error } = await sb.rpc(fn, args);
    if (error) setError(error.message);
    else flash(ok);
    load();
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!sb || !userId) return;
    setError(null);
    const { error } = await sb.from("profiles").upsert({
      user_id: userId,
      full_name: name.trim() || null,
      phone: phone.trim() || null,
    });
    if (error) setError(error.message);
    else flash("Datos guardados ✓");
  }

  if (!sb) return <p className="p-10">La base de datos no está conectada.</p>;
  if (!ready) return <p className="p-10 text-muted">Cargando…</p>;
  if (!email)
    return (
      <LoginForm
        key={invited}
        sb={sb}
        title="Mi cuenta"
        defaultMode="link"
        defaultEmail={invited}
      />
    );

  const today = new Date().toISOString().slice(0, 10);
  const active =
    (memberships ?? []).find(
      (m) => m.status === "active" && (!m.ends_on || m.ends_on >= today),
    ) ?? null;
  const past = (memberships ?? []).filter((m) => m !== active);
  // Próximos 7 días: las clases del abono (y la clase de prueba)
  const nowHm = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
  const week: {
    date: string;
    time: string;
    name: string;
    extra: string;
    trial?: boolean;
    cancelled?: string;
    seriesId?: string;
  }[] = [];
  const cancelReason = (seriesId: string | undefined, date: string) => {
    const c = cancels.find(
      (x) =>
        date >= x.date_from &&
        date <= x.date_to &&
        (x.series_id === null || x.series_id === seriesId),
    );
    return c ? c.reason || "Sin clase" : undefined;
  };
  for (let i = 0; i < 7; i++) {
    const date = localDate(tz, i);
    const [y, mo, d] = date.split("-").map(Number);
    const isoDow = ((new Date(Date.UTC(y, mo - 1, d)).getUTCDay() + 6) % 7) + 1;
    for (const ms of active?.membership_series ?? []) {
      const c = ms.class_series;
      if (!c || c.weekday !== isoDow) continue;
      if (active?.ends_on && date > active.ends_on) continue;
      if (active && date < active.starts_on) continue;
      if (i === 0 && hhmm(c.start_time) <= nowHm) continue;
      week.push({
        date,
        cancelled: cancelReason(ms.series_id, date),
        seriesId: ms.series_id,
        time: hhmm(c.start_time),
        name: c.name,
        extra: [
          c.level
            ? /^[0-9]/.test(c.level)
              ? `Nivel ${c.level}`
              : c.level
            : null,
          c.rooms?.name,
          ROLE[ms.role],
        ]
          .filter(Boolean)
          .join(" · "),
      });
    }
    if (
      trial &&
      trial.status !== "cancelled" &&
      trial.class_date === date &&
      trial.class_series
    )
      week.push({
        date,
        time: hhmm(trial.class_series.start_time),
        name: trial.class_series.name,
        extra: "Clase de prueba",
        trial: true,
        cancelled: cancelReason(undefined, date),
      });
  }
  for (const a of absences) {
    if (!a.used_date || !a.used) continue;
    if (a.used_date < localDate(tz, 0) || a.used_date > localDate(tz, 6))
      continue;
    if (a.used_date === localDate(tz, 0) && hhmm(a.used.start_time) <= nowHm)
      continue;
    week.push({
      date: a.used_date,
      time: hhmm(a.used.start_time),
      name: a.used.name,
      extra: "Recuperación",
    });
  }
  week.sort((x, y) => (x.date + x.time).localeCompare(y.date + y.time));
  const todayLocal = localDate(tz, 0);
  const tomorrowLocal = localDate(tz, 1);
  const dayLabel = (d: string) =>
    d === todayLocal
      ? "Hoy"
      : d === tomorrowLocal
        ? "Mañana"
        : formatDayLong(d);

  // Asistencia
  const monthPrefix = todayLocal.slice(0, 7);
  const presentMonth = attendance.filter(
    (x) => x.present && x.class_date.startsWith(monthPrefix),
  ).length;
  const presentTotal = attendance.filter((x) => x.present).length;

  // Renovación manual: desde 15 días antes del final
  const today0 = localDate(tz, 0);
  const daysLeft = active?.ends_on
    ? Math.round(
        (Date.parse(active.ends_on + "T12:00:00Z") -
          Date.parse(today0 + "T12:00:00Z")) /
          864e5,
      )
    : null;
  const myPending = payments.filter(
    (x) => x.membership_id === active?.id && x.status === "pending",
  );
  const nextStart = active?.ends_on
    ? new Date(Date.parse(active.ends_on + "T12:00:00Z") + 864e5)
        .toISOString()
        .slice(0, 10)
    : null;
  const canRenew =
    !!active &&
    !!active.ends_on &&
    daysLeft !== null &&
    daysLeft >= 0 &&
    daysLeft <= 15 &&
    (!active.auto_renew || !!PAID_AT_SCHOOL[active.payment_method ?? ""]);
  const monthName = (iso: string) =>
    new Date(iso + "T12:00:00").toLocaleDateString("es-ES", { month: "long" });

  const paidAtSchool =
    !!active && !!PAID_AT_SCHOOL[active.payment_method ?? ""];
  const nowIso = new Date().toISOString();
  const upcoming = privates.filter((p) => p.starts_at >= nowIso).reverse();
  const pastPrivates = privates.filter((p) => p.starts_at < nowIso);
  const when = (ts: string) =>
    formatInTz(ts, tz, {
      weekday: "long",
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
    });

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-5 px-4 py-8 sm:px-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-bold">Mi cuenta</h1>
          <p className="mt-1 text-sm text-muted">
            {email} ·{" "}
            <button
              type="button"
              className="underline"
              onClick={() => sb.auth.signOut()}
            >
              Salir
            </button>
          </p>
        </div>
        {sb && <NotificationBell sb={sb} studioId={studio.id} />}
      </div>

      {invited && invited !== email.toLowerCase() && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-ink bg-white px-4 py-3 text-sm">
          <span>
            Has entrado como <b>{email}</b>, pero tu abono es para{" "}
            <b>{invited}</b>.
          </span>
          <button
            type="button"
            onClick={() => sb.auth.signOut()}
            className="h-10 rounded-xl bg-ink px-4 font-bold text-white"
          >
            Entrar como {invited}
          </button>
        </div>
      )}

      {msg && (
        <p className="rounded-xl bg-ok-soft px-4 py-3 text-sm font-semibold text-ok-text">
          {msg}
        </p>
      )}
      {error && (
        <p className="rounded-xl bg-accent-soft px-4 py-3 text-sm font-semibold text-accent-text">
          {error}
        </p>
      )}

      {/* ── Abono ── */}
      <section className="rounded-3xl bg-white p-5">
        <h2 className="font-display text-xl font-bold">Mi abono</h2>
        {memberships === null ? (
          <p className="mt-3 text-muted">Cargando…</p>
        ) : !active ? (
          <div className="mt-3 flex flex-col gap-3">
            <p className="text-muted">No tienes un abono activo.</p>
            <Link
              href={`/${studio.slug}`}
              className="flex h-12 w-fit items-center rounded-xl bg-accent px-5 font-bold text-on-accent"
            >
              Elegir mis clases
            </Link>
          </div>
        ) : (
          <div className="mt-3 flex flex-col gap-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="text-lg font-bold">{active.plans?.name}</div>
              <div className="font-display text-2xl font-bold">
                {active.plans
                  ? formatPrice(active.plans.price_cents, studio.currency)
                  : ""}
                <span className="ml-1 font-sans text-sm font-semibold text-muted">
                  / mes
                </span>
              </div>
            </div>

            <ul className="flex flex-col gap-2">
              {active.membership_series.map((ms, i) =>
                ms.class_series ? (
                  <li
                    key={i}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-paper px-3 py-2.5 text-sm"
                  >
                    <span>
                      <b>{ms.class_series.name}</b>
                      <span className="text-muted">
                        {ms.class_series.level
                          ? ` · ${ms.class_series.level}`
                          : ""}
                        {ms.class_series.rooms?.name
                          ? ` · ${ms.class_series.rooms.name}`
                          : ""}
                        {ROLE[ms.role]
                          ? both
                            ? ` · Ambos (prefiere ${ROLE[ms.role]})`
                            : ` · ${ROLE[ms.role]}`
                          : ""}
                      </span>
                    </span>
                    <span className="font-semibold">
                      {DAYS.at(ms.class_series.weekday - 1)}{" "}
                      {hhmm(ms.class_series.start_time)}
                    </span>
                  </li>
                ) : null,
              )}
            </ul>

            {pending && (
              <div className="rounded-xl bg-accent-soft px-3 py-2.5 text-sm leading-relaxed">
                <b>
                  Desde el{" "}
                  {new Date(pending.from + "T12:00:00").toLocaleDateString(
                    "es-ES",
                    { day: "numeric", month: "long" },
                  )}
                  :
                </b>{" "}
                {pending.names.join(", ")}.{" "}
                <a href={`/${studio.slug}`} className="font-semibold underline">
                  Cambiar
                </a>
              </div>
            )}

            {mods.roles_both &&
              active.membership_series.some(
                (ms) => ms.role === "leader" || ms.role === "follower",
              ) && (
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={both}
                    onChange={async (e) => {
                      const v = e.target.checked;
                      setBothState(v);
                      await sb!.rpc("set_my_both_roles", {
                        p_studio: studio.id,
                        p_both: v,
                      });
                      flash(
                        v
                          ? "Listo: bailas los dos roles (Ambos)."
                          : "Listo: solo tu rol principal.",
                      );
                    }}
                    className="h-5 w-5"
                  />
                  Bailo los dos roles (Ambos). Si falta pareja, el profe puede
                  pedirme el otro rol.
                </label>
              )}
            <div
              className={`rounded-xl px-3 py-3 text-sm ${active.auto_renew && !paidAtSchool ? "bg-ok-soft text-ok-text" : "bg-paper"}`}
            >
              {paidAtSchool ? (
                <>
                  <b>
                    Pagado en la escuela (
                    {PAID_AT_SCHOOL[active.payment_method ?? ""]}) hasta el{" "}
                    {active.ends_on ? day(active.ends_on) : "final del mes"}.
                  </b>
                  {studio.renewal_mode !== "manual" && (
                    <fieldset className="mt-3 flex flex-col gap-2">
                      <legend className="mb-1 font-semibold">
                        ¿Y después
                        {active.ends_on ? ` del ${day(active.ends_on)}` : ""}?
                      </legend>
                      {(
                        [
                          [
                            false,
                            "Pagaré en la escuela",
                            "Como ahora: pagas allí y la escuela renueva tu abono.",
                          ],
                          [
                            true,
                            "Renovar con tarjeta cada mes",
                            "Se renueva solo con las mismas clases. Lo puedes cancelar cuando quieras.",
                          ],
                        ] as const
                      ).map(([card, label, hint]) => (
                        <label
                          key={label}
                          className={`flex cursor-pointer gap-2 rounded-xl border bg-white p-3 ${active.auto_renew === card ? "border-2 border-ink" : "border-line"}`}
                        >
                          <input
                            type="radio"
                            name="next-payment"
                            checked={active.auto_renew === card}
                            onChange={() =>
                              call(
                                "set_my_next_payment",
                                { p_studio: studio.id, p_card: card },
                                card
                                  ? "Listo: al terminar, tu abono se renovará con tarjeta. Te avisaremos antes."
                                  : "Listo: al terminar, pagarás en la escuela.",
                              )
                            }
                            className="mt-1 h-4 w-4"
                          />
                          <span>
                            <b className="block">{label}</b>
                            <span className="text-xs text-muted">{hint}</span>
                          </span>
                        </label>
                      ))}
                    </fieldset>
                  )}
                </>
              ) : active.auto_renew ? (
                <b>Se renueva automáticamente cada mes.</b>
              ) : (
                <>
                  <b>
                    Válido hasta el{" "}
                    {active.ends_on ? day(active.ends_on) : "final del mes"}.
                  </b>{" "}
                  No se renueva solo.
                </>
              )}
              <div className="mt-1 text-xs opacity-80">
                {active.starts_on > localDate(tz, 0) ? (
                  <b>Empieza el {day(active.starts_on)}</b>
                ) : (
                  <>Desde el {day(active.starts_on)}</>
                )}
                {active.period_cents != null &&
                  active.period_sessions != null &&
                  active.period_cents !== active.plans?.price_cents && (
                    <>
                      {" "}
                      · Primer mes:{" "}
                      {formatPrice(active.period_cents, studio.currency)} (
                      {active.period_sessions}{" "}
                      {active.period_sessions === 1 ? "clase" : "clases"})
                    </>
                  )}
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Link
                href={`/${studio.slug}`}
                className="flex h-11 items-center rounded-xl bg-ink px-4 text-sm font-bold text-white"
              >
                Cambiar mis clases
              </Link>
              {paidAtSchool ? null : active.auto_renew ? (
                <button
                  type="button"
                  onClick={() =>
                    call(
                      "cancel_my_renewal",
                      { p_studio: studio.id },
                      "Listo: tu abono ya no se renovará. Sigues teniendo tus clases hasta el final del mes pagado.",
                      "¿Dejar de renovar tu abono? Seguirás teniendo tus clases hasta el final del mes pagado.",
                    )
                  }
                  className="h-11 rounded-xl border border-line px-4 text-sm font-bold"
                >
                  Dejar de renovar
                </button>
              ) : (
                studio.renewal_mode !== "manual" && (
                  <button
                    type="button"
                    onClick={() =>
                      call(
                        "resume_my_renewal",
                        { p_studio: studio.id },
                        "Tu abono se renovará automáticamente cada mes ✓",
                      )
                    }
                    className="h-11 rounded-xl border border-line px-4 text-sm font-bold"
                  >
                    Renovar automáticamente
                  </button>
                )
              )}
            </div>
          </div>
        )}
      </section>

      <InstallApp hint="Tus clases, «Voy / No voy» y avisos de la escuela, en tu móvil." />
      {sb && <PushToggle sb={sb} />}

      {/* ── Renovar / pagos pendientes ── */}
      {active && (myPending.length > 0 || canRenew) && (
        <section className="flex flex-col gap-3 rounded-3xl border-2 border-ink bg-white p-5">
          {myPending.map((x) => (
            <p key={x.id} className="text-sm">
              <b>Pendiente de pago:</b>{" "}
              {x.period_end
                ? `${day(x.period_start)} – ${day(x.period_end)}`
                : day(x.period_start)}{" "}
              · <b>{formatPrice(x.amount_cents, studio.currency)}</b>
              <span className="text-muted">
                {" "}
                · Paga en la escuela. El pago online llegará pronto.
              </span>
            </p>
          ))}
          {canRenew && nextStart && (
            <>
              <p className="text-sm">
                Tu abono termina el <b>{day(active.ends_on!)}</b>
                {daysLeft === 0
                  ? " (hoy)"
                  : daysLeft === 1
                    ? " (mañana)"
                    : ` (en ${daysLeft} días)`}
                . ¿Seguimos en {monthName(nextStart)}?
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    call(
                      "renew_my_membership",
                      { p_studio: studio.id },
                      `Renovado ✓ Paga ${active.plans ? formatPrice(active.plans.price_cents, studio.currency) : ""} en la escuela.`,
                      `¿Renovar tu abono para ${monthName(nextStart)} con las mismas clases${active.plans ? ` (${formatPrice(active.plans.price_cents, studio.currency)})` : ""}? Lo pagas en la escuela.`,
                    )
                  }
                  className="h-11 rounded-xl bg-accent px-4 text-sm font-bold text-on-accent"
                >
                  Renovar {monthName(nextStart)}
                  {active.plans
                    ? ` · ${formatPrice(active.plans.price_cents, studio.currency)}`
                    : ""}
                </button>
                <a
                  href={`/${studio.slug}`}
                  className="flex h-11 items-center rounded-xl border border-line px-4 text-sm font-bold"
                >
                  Cambiar de clases
                </a>
              </div>
            </>
          )}
        </section>
      )}

      {/* ── Esta semana ── */}
      {active && (
        <section className="rounded-3xl bg-white p-5">
          <h2 className="font-display text-xl font-bold">
            Mis próximas clases
          </h2>
          {week.length === 0 ? (
            <p className="mt-3 text-muted">
              No tienes clases en los próximos 7 días.
            </p>
          ) : (
            <ul className="mt-3 flex flex-col gap-2">
              {week.map((w, k) => (
                <li
                  key={k}
                  className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl px-3 py-3 text-sm sm:flex-nowrap ${w.cancelled ? "bg-accent-soft/50" : "bg-paper"}`}
                >
                  <span className="font-bold sm:w-44 sm:shrink-0">
                    {cap(dayLabel(w.date))}
                  </span>
                  <span className="font-semibold sm:w-12 sm:shrink-0">
                    {w.time}
                  </span>
                  <span className="min-w-0 basis-full sm:flex-1 sm:basis-auto">
                    <b>{w.name}</b>
                    {w.extra && (
                      <span className="text-muted"> · {w.extra}</span>
                    )}
                    {w.cancelled && (
                      <span className="block font-semibold text-accent-text">
                        Cancelada · {w.cancelled}
                      </span>
                    )}
                  </span>
                  {w.seriesId && !w.cancelled && (
                    <span
                      className="flex shrink-0 gap-1 sm:ml-auto"
                      role="group"
                      aria-label={`¿Vas a ${w.name}?`}
                    >
                      {([true, false] as const).map((going) => {
                        const key = `${w.seriesId}|${w.date}`;
                        const on = rsvp[key] === going;
                        return (
                          <button
                            key={String(going)}
                            type="button"
                            aria-pressed={on}
                            onClick={async () => {
                              if (!sb) return;
                              setRsvp({ ...rsvp, [key]: going });
                              const absent = absences.some(
                                (a) =>
                                  a.series_id === w.seriesId &&
                                  a.class_date === w.date,
                              );
                              if (!going && mods.recoveries) {
                                const { data, error } = await sb.rpc(
                                  "cancel_my_class",
                                  { p_series: w.seriesId, p_date: w.date },
                                );
                                if (error) setError(error.message);
                                else {
                                  const r = (
                                    Array.isArray(data) ? data[0] : data
                                  ) as {
                                    recoverable: boolean;
                                    recover_until: string | null;
                                  } | null;
                                  flash(
                                    r?.recoverable && r.recover_until
                                      ? `Hecho. Puedes recuperar esta clase hasta el ${day(r.recover_until)}: elige cuándo en «Recuperaciones».`
                                      : `Hecho. Avisaste con menos de ${rules.hours} h, así que esta clase no se puede recuperar.`,
                                  );
                                }
                                load();
                                return;
                              }
                              if (going && absent) {
                                const { error } = await sb.rpc(
                                  "undo_my_cancel",
                                  { p_series: w.seriesId, p_date: w.date },
                                );
                                if (error) setError(error.message);
                                load();
                                return;
                              }
                              const { error } = await sb.rpc("set_my_rsvp", {
                                p_series: w.seriesId,
                                p_date: w.date,
                                p_going: going,
                              });
                              if (error) {
                                setError(error.message);
                                load();
                              }
                            }}
                            className={`h-9 rounded-lg px-2.5 text-xs font-bold ${
                              on
                                ? going
                                  ? "bg-few text-white"
                                  : "bg-ink text-white"
                                : "border border-line bg-white text-muted"
                            }`}
                          >
                            {going ? "Voy" : "No voy"}
                          </button>
                        );
                      })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* ── Recuperaciones ── */}
      {mods.recoveries && active && (
        <section className="flex flex-col gap-3 rounded-3xl bg-white p-5">
          <div>
            <h2 className="font-display text-xl font-bold">Recuperaciones</h2>
            <p className="mt-1 text-sm text-muted">
              Si avisas con «No voy» al menos {rules.hours} h antes, puedes
              recuperar la clase en los {rules.days} días siguientes, en tu
              nivel o uno inferior, si hay plaza.
            </p>
          </div>
          {absences.filter(
            (a) =>
              (a.recoverable &&
                !a.used_series &&
                a.recover_until &&
                a.recover_until >= localDate(tz, 0)) ||
              (a.used_date && a.used_date >= localDate(tz, 0)),
          ).length === 0 ? (
            <p className="text-sm text-muted">
              No tienes clases para recuperar.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {absences
                .filter(
                  (a) =>
                    (a.recoverable &&
                      !a.used_series &&
                      a.recover_until &&
                      a.recover_until >= localDate(tz, 0)) ||
                    (a.used_date && a.used_date >= localDate(tz, 0)),
                )
                .map((a) => (
                  <li
                    key={a.id}
                    className="flex flex-col gap-2 rounded-xl bg-paper px-3 py-3 text-sm"
                  >
                    <span>
                      No vas el <b>{day(a.class_date)}</b> · {a.orig?.name}
                      {a.orig?.level ? ` ${a.orig.level}` : ""}
                    </span>
                    {a.used_date && a.used ? (
                      <span className="flex flex-wrap items-center gap-3">
                        <span className="font-semibold text-ok-text">
                          ✓ La recuperas el {day(a.used_date)} a las{" "}
                          {hhmm(a.used.start_time)} · {a.used.name}
                          {a.used.level ? ` ${a.used.level}` : ""}
                        </span>
                        <button
                          type="button"
                          className="text-xs text-muted underline"
                          onClick={() =>
                            call(
                              "cancel_my_recovery",
                              { p_absence: a.id },
                              "Recuperación cancelada.",
                              "¿Cancelar esta recuperación? Podrás elegir otra clase.",
                            )
                          }
                        >
                          Cambiar
                        </button>
                      </span>
                    ) : (
                      <>
                        <span className="text-muted">
                          Recupérala hasta el{" "}
                          {a.recover_until ? day(a.recover_until) : ""}.
                        </span>
                        {options[a.id] === undefined ? (
                          <button
                            type="button"
                            className="h-10 self-start rounded-xl bg-ink px-4 font-bold text-white"
                            onClick={async () => {
                              if (!sb) return;
                              setOptions({ ...options, [a.id]: null });
                              const { data } = await sb.rpc(
                                "recovery_options",
                                { p_absence: a.id },
                              );
                              setOptions((o) => ({
                                ...o,
                                [a.id]: (data ?? []) as NonNullable<
                                  (typeof options)[string]
                                >,
                              }));
                            }}
                          >
                            Elegir clase
                          </button>
                        ) : options[a.id] === null ? (
                          <span className="text-muted">Buscando clases…</span>
                        ) : options[a.id]!.length === 0 ? (
                          <span className="text-muted">
                            Ahora mismo no hay clases con plaza para recuperar.
                          </span>
                        ) : (
                          <div className="flex flex-col gap-1.5">
                            {options[a.id]!.map((o) => (
                              <button
                                key={o.series_id + o.class_date}
                                type="button"
                                disabled={o.free <= 0}
                                onClick={() =>
                                  call(
                                    "book_recovery",
                                    {
                                      p_absence: a.id,
                                      p_series: o.series_id,
                                      p_date: o.class_date,
                                    },
                                    "¡Listo! Recuperación reservada.",
                                  )
                                }
                                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-white px-3 py-2 text-left disabled:opacity-40"
                              >
                                <span>
                                  <b>{cap(formatDayLong(o.class_date))}</b> ·{" "}
                                  {hhmm(o.start_time)} · {o.name}
                                  {o.level ? ` ${o.level}` : ""}
                                  {o.room ? (
                                    <span className="text-muted">
                                      {" "}
                                      · {o.room}
                                    </span>
                                  ) : null}
                                </span>
                                <span
                                  className={
                                    o.free > 0 ? "text-ok-text" : "text-muted"
                                  }
                                >
                                  {o.free > 0
                                    ? `${o.free} ${o.free === 1 ? "plaza" : "plazas"}`
                                    : "Completa"}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </li>
                ))}
            </ul>
          )}
        </section>
      )}

      {/* ── Asistencia ── */}
      {attendance.length > 0 && (
        <section className="rounded-3xl bg-white p-5">
          <h2 className="font-display text-xl font-bold">Mi asistencia</h2>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-paper px-4 py-3">
              <div className="text-xs font-semibold text-muted">Este mes</div>
              <div className="font-display text-2xl font-bold">
                {presentMonth}
              </div>
            </div>
            <div className="rounded-xl bg-paper px-4 py-3">
              <div className="text-xs font-semibold text-muted">En total</div>
              <div className="font-display text-2xl font-bold">
                {presentTotal}
              </div>
            </div>
          </div>
          <ul className="mt-3 flex flex-col">
            {attendance.slice(0, 8).map((x, k) => (
              <li
                key={k}
                className="flex justify-between gap-2 border-t border-line py-2 text-sm"
              >
                <span>
                  <span>{cap(formatDayLong(x.class_date))}</span>
                  <span className="text-muted"> · {x.class_series?.name}</span>
                </span>
                <span
                  className={
                    x.present ? "font-semibold text-ok-text" : "text-muted"
                  }
                >
                  {x.present ? "Fui ✓" : "No fui"}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ── Clase de prueba ── */}
      {trial && trial.status === "booked" && trial.class_date >= today && (
        <section className="rounded-3xl bg-white p-5">
          <h2 className="font-display text-xl font-bold">Mi clase de prueba</h2>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm">
              <b>{trial.class_series?.name}</b>
              <div className="text-muted">
                {cap(formatDayLong(trial.class_date))}
                {trial.class_series
                  ? ` · ${hhmm(trial.class_series.start_time)}`
                  : ""}
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                call(
                  "cancel_my_trial",
                  { p_studio: studio.id },
                  "Clase de prueba cancelada. Puedes reservar otro día.",
                  "¿Cancelar tu clase de prueba?",
                )
              }
              className="h-10 rounded-lg border border-line px-3 text-sm font-semibold"
            >
              Cancelar
            </button>
          </div>
        </section>
      )}

      {/* ── Particulares ── */}
      {(upcoming.length > 0 || pastPrivates.length > 0) && (
        <section className="rounded-3xl bg-white p-5">
          <h2 className="font-display text-xl font-bold">
            Mis clases particulares
          </h2>
          {upcoming.length === 0 ? (
            <p className="mt-3 text-sm text-muted">
              No tienes clases particulares próximas.
            </p>
          ) : (
            <ul className="mt-3 flex flex-col gap-2">
              {upcoming.map((p) => (
                <li
                  key={p.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-paper px-3 py-2.5 text-sm"
                >
                  <span>
                    <b>{p.option_name}</b>
                    <span className="block text-muted">
                      {cap(when(p.starts_at))}
                    </span>
                    <span className="text-xs text-muted">
                      {p.status === "pending"
                        ? "Pendiente de confirmar"
                        : "Confirmada"}
                      {p.meeting_url && (
                        <>
                          {" · "}
                          <a
                            href={p.meeting_url}
                            target="_blank"
                            className="font-semibold underline"
                          >
                            enlace online
                          </a>
                        </>
                      )}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      call(
                        "cancel_my_private",
                        { p_booking: p.id },
                        "Clase cancelada.",
                        "¿Cancelar esta clase particular?",
                      )
                    }
                    className="h-10 rounded-lg border border-line bg-white px-3 text-sm font-semibold"
                  >
                    Cancelar
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-muted">
            Puedes cancelar hasta {studio.cancel_hours} h antes de la clase.
          </p>
        </section>
      )}

      {/* ── Reservas de sala ── */}
      {roomBookings.length > 0 && (
        <section className="flex flex-col gap-3 rounded-3xl bg-white p-5">
          <h2 className="font-display text-xl font-bold">
            Mis reservas de sala
          </h2>
          {roomBookings.map((b) => (
            <div
              key={b.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-paper px-4 py-3"
            >
              <div className="min-w-0 text-sm">
                <b>{b.room_name}</b>
                <div className="first-letter:uppercase">
                  {formatInTz(b.starts_at, tz, {
                    weekday: "long",
                    day: "numeric",
                    month: "long",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                  –
                  {formatInTz(b.ends_at, tz, {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </div>
                <div className="text-xs text-muted">
                  {b.status === "pending"
                    ? "Pendiente de confirmar"
                    : "Confirmada"}{" "}
                  · {formatPrice(b.price_cents, studio.currency)}
                </div>
              </div>
              <button
                type="button"
                onClick={async () => {
                  if (
                    !window.confirm(
                      `¿Cancelar la reserva de ${b.room_name}? La hora queda libre para otra persona.`,
                    )
                  )
                    return;
                  const { error } = await sb!.rpc("cancel_my_room_booking", {
                    p_id: b.id,
                  });
                  if (error) window.alert(error.message);
                  else {
                    notifyRoom(sb!, b.id, "client_cancelled");
                    setRoomBookings((list) =>
                      list.filter((x) => x.id !== b.id),
                    );
                  }
                }}
                className="h-10 rounded-xl border border-line bg-white px-4 text-sm font-bold"
              >
                Cancelar
              </button>
            </div>
          ))}
          <Link
            href={`/${studio.slug}/salas`}
            className="text-sm font-semibold underline"
          >
            Reservar otra sala
          </Link>
        </section>
      )}

      {/* ── Datos ── */}
      <form
        onSubmit={saveProfile}
        className="flex flex-col gap-3 rounded-3xl bg-white p-5"
      >
        <h2 className="font-display text-xl font-bold">Mis datos</h2>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3">
          <label className="flex flex-col gap-1 text-xs font-bold text-muted">
            Nombre
            <input
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-11 rounded-xl border border-line px-3 text-sm text-ink outline-none focus:border-ink"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-bold text-muted">
            Teléfono
            <input
              type="tel"
              autoComplete="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="h-11 rounded-xl border border-line px-3 text-sm text-ink outline-none focus:border-ink"
            />
          </label>
        </div>
        <button
          type="submit"
          className="h-11 w-fit rounded-xl bg-ink px-5 text-sm font-bold text-white"
        >
          Guardar
        </button>
      </form>

      {/* ── Contraseña ── */}
      <PasswordBox
        sb={sb}
        email={email}
        title="Entrar más rápido"
        text="Crea una contraseña y la próxima vez entra con tu email y contraseña, sin esperar el enlace. Tu navegador puede guardarla."
      />

      {/* ── Historial ── */}
      {(past.length > 0 || pastPrivates.length > 0) && (
        <section className="rounded-3xl bg-white p-5">
          <h2 className="font-display text-xl font-bold">Historial</h2>
          <ul className="mt-3 flex flex-col">
            {past.map((m) => (
              <li
                key={m.id}
                className="flex flex-wrap justify-between gap-2 border-t border-line py-2.5 text-sm"
              >
                <span>
                  <b>{m.plans?.name}</b>
                  <span className="text-muted">
                    {" "}
                    · {day(m.starts_on)}
                    {m.ends_on && m.ends_on !== m.starts_on
                      ? ` – ${day(m.ends_on)}`
                      : ""}
                    {PAID_AT_SCHOOL[m.payment_method ?? ""]
                      ? ` · ${PAID_AT_SCHOOL[m.payment_method ?? ""]}`
                      : ""}
                  </span>
                  {m.status === "cancelled" && (
                    <span className="ml-2 rounded-full bg-paper px-2 py-0.5 text-xs font-semibold text-muted">
                      Cancelado
                    </span>
                  )}
                </span>
                <span className="text-muted">
                  {m.plans
                    ? formatPrice(m.plans.price_cents, studio.currency)
                    : ""}
                  {m.enrollment_fee_cents > 0
                    ? ` + matrícula ${formatPrice(m.enrollment_fee_cents, studio.currency)}`
                    : ""}
                </span>
              </li>
            ))}
            {pastPrivates.map((p) => (
              <li
                key={p.id}
                className="flex flex-wrap justify-between gap-2 border-t border-line py-2.5 text-sm"
              >
                <span>
                  <b>{p.option_name}</b>
                  <span className="text-muted">
                    {" "}
                    · {cap(when(p.starts_at))}
                  </span>
                </span>
                <span className="text-muted">
                  {formatPrice(p.price_cents, studio.currency)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
