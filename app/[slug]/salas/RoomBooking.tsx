"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { formatPrice } from "@/lib/pricing";
import {
  formatDayLong,
  formatInTz,
  localDate,
  localToIso,
} from "@/lib/private";
import {
  durationLabel,
  fromMin,
  hm,
  toMin,
  type Busy,
  type RentData,
  hoursSummary,
  notifyRoom,
  roomIntervals,
} from "@/lib/rooms";
import type { SupabaseConfig } from "@/lib/useAccount";
import { useSession } from "@/lib/useSession";

type Pending = {
  roomId: string;
  day: string;
  minutes: number;
  start: string;
  name: string;
  phone: string;
  purpose: string;
};
type MyBooking = {
  id: string;
  room_name: string;
  starts_at: string;
  ends_at: string;
  status: string;
  price_cents: number;
};

const DAYS_AHEAD = 30;
const STEP = 30;

export default function RoomBooking({
  data,
  cfg,
}: {
  data: RentData;
  cfg: SupabaseConfig;
}) {
  const { studio, rooms } = data;
  const tz = studio.timezone;
  const { sb, email, userId } = useSession(cfg);
  const storeKey = `rtp:${studio.slug}:sala`;
  const minMin = studio.rent_min_minutes;

  const [roomId, setRoomId] = useState<string | null>(
    rooms.length === 1 ? rooms[0].id : null,
  );
  const [day, setDay] = useState<string>(localDate(tz));
  const [minutes, setMinutes] = useState(minMin);
  const [start, setStart] = useState<string | null>(null); // «HH:MM» local
  const [busy, setBusy] = useState<Busy[] | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [purpose, setPurpose] = useState("");
  const [step, setStep] = useState<"choose" | "email" | "sent" | "done">(
    "choose",
  );
  const [emailInput, setEmailInput] = useState("");
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<MyBooking | null>(null);
  const [mine, setMine] = useState<MyBooking[]>([]);

  const room = rooms.find((r) => r.id === roomId) ?? null;
  const [zoom, setZoom] = useState<string | null>(null);
  // Horario y días de cada sala (si no tiene, el general de la escuela)
  const intervalsOf = (d: string) =>
    room ? roomIntervals(room, studio, d) : [];
  const dayOk = (d: string) => intervalsOf(d).length > 0;
  // La franja más larga de la semana, para ofrecer duraciones
  const longest = room
    ? Math.max(
        0,
        ...[1, 2, 3, 4, 5, 6, 7].flatMap((i) =>
          roomIntervals(room, studio, localDate(tz, i)).map(
            (x) => x.to - x.from,
          ),
        ),
      )
    : 0;

  // Recuperar la elección después de volver del enlace del email
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storeKey);
      if (!raw) return;
      const p = JSON.parse(raw) as Pending;
      if (!rooms.some((r) => r.id === p.roomId)) return;
      setRoomId(p.roomId);
      setDay(p.day);
      setMinutes(p.minutes);
      setStart(p.start);
      setName(p.name);
      setPhone(p.phone);
      setPurpose(p.purpose);
    } catch {}
  }, [storeKey, rooms]);

  // Si la sala no se alquila el día elegido, saltar al primer día que sí
  useEffect(() => {
    if (!room) return;
    const ok = (d: string) => roomIntervals(room, studio, d).length > 0;
    if (ok(day)) return;
    for (let i = 0; i < DAYS_AHEAD; i++) {
      const d = localDate(tz, i);
      if (ok(d)) {
        setDay(d);
        return;
      }
    }
  }, [room, day, tz]);

  const loadBusy = useCallback(async () => {
    if (!sb || !roomId) return;
    setBusy(null);
    const { data: rows } = await sb.rpc("room_busy", {
      p_room: roomId,
      p_from: day,
      p_days: 1,
    });
    setBusy((rows ?? []) as Busy[]);
  }, [sb, roomId, day]);

  useEffect(() => {
    loadBusy();
  }, [loadBusy]);

  const loadMine = useCallback(async () => {
    if (!sb || !userId) return;
    const { data: rows } = await sb
      .from("room_bookings")
      .select("id, room_name, starts_at, ends_at, status, price_cents")
      .eq("studio_id", studio.id)
      .eq("user_id", userId)
      .neq("status", "cancelled")
      .gte("ends_at", new Date().toISOString())
      .order("starts_at");
    setMine((rows ?? []) as MyBooking[]);
  }, [sb, userId, studio.id]);

  useEffect(() => {
    loadMine();
  }, [loadMine]);

  // Ocupado ese día, en minutos locales
  const taken = useMemo(
    () =>
      (busy ?? []).map((b) => ({
        from: toMin(
          formatInTz(b.starts_at, tz, {
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
          }),
        ),
        to:
          toMin(
            formatInTz(b.ends_at, tz, {
              hour: "2-digit",
              minute: "2-digit",
              hourCycle: "h23",
            }),
          ) || 24 * 60,
        kind: b.kind,
      })),
    [busy, tz],
  );

  const durations = useMemo(() => {
    const list: number[] = [];
    for (let m = minMin; m <= Math.max(240, minMin) && m <= longest; m += STEP)
      list.push(m);
    return list;
  }, [minMin, longest]);

  const starts = useMemo(() => {
    if (busy === null) return null;
    if (!dayOk(day)) return [];
    const soon = Date.now() + 60 * 60 * 1000;
    const list: string[] = [];
    for (const iv of intervalsOf(day))
      for (let t = iv.from; t + minutes <= iv.to; t += STEP) {
        if (taken.some((b) => b.from < t + minutes && b.to > t)) continue;
        if (new Date(localToIso(day, fromMin(t), tz)).getTime() < soon)
          continue;
        list.push(fromMin(t));
      }
    return [...new Set(list)].sort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intervalsOf depende de room
  }, [busy, taken, minutes, day, tz, room]);

  const dayList = useMemo(
    () => Array.from({ length: DAYS_AHEAD }, (_, i) => localDate(tz, i)),
    [tz],
  );
  const price = room ? Math.round((room.rent_price_cents * minutes) / 60) : 0;
  const when = (ts: string) =>
    formatInTz(ts, tz, {
      weekday: "long",
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
    });
  const until = (ts: string) =>
    formatInTz(ts, tz, { hour: "2-digit", minute: "2-digit" });

  async function onContinue() {
    setError(null);
    if (!sb || !room || !start) return;
    if (!email) {
      try {
        localStorage.setItem(
          storeKey,
          JSON.stringify({
            roomId: room.id,
            day,
            minutes,
            start,
            name,
            phone,
            purpose,
          } satisfies Pending),
        );
      } catch {}
      setStep("email");
      return;
    }
    setWorking(true);
    const { data: id, error } = await sb.rpc("book_room", {
      p_room: room.id,
      p_start: localToIso(day, start, tz),
      p_minutes: minutes,
      p_name: name,
      p_phone: phone,
      p_purpose: purpose,
    });
    setWorking(false);
    if (error) {
      setError(error.message);
      loadBusy();
      return;
    }
    try {
      localStorage.removeItem(storeKey);
    } catch {}
    const { data: b } = await sb
      .from("room_bookings")
      .select("id, room_name, starts_at, ends_at, status, price_cents")
      .eq("id", id)
      .single();
    setDone((b as MyBooking) ?? null);
    notifyRoom(sb, id as string, "requested");
    setStep("done");
    setStart(null);
    loadBusy();
    loadMine();
  }

  async function onSendLink(e: React.FormEvent) {
    e.preventDefault();
    if (!sb) return;
    setWorking(true);
    setError(null);
    const { error } = await sb.auth.signInWithOtp({
      email: emailInput.trim(),
      options: { emailRedirectTo: window.location.href.split("#")[0] },
    });
    setWorking(false);
    if (error)
      setError(
        error.message.includes("rate limit")
          ? "Demasiados emails en poco tiempo. Prueba en un rato."
          : error.message,
      );
    else setStep("sent");
  }

  async function cancel(b: MyBooking) {
    if (!sb || !window.confirm(`¿Cancelar la reserva de ${b.room_name}?`))
      return;
    const { error } = await sb.rpc("cancel_my_room_booking", { p_id: b.id });
    if (error) setError(error.message);
    else notifyRoom(sb, b.id, "client_cancelled");
    loadMine();
    loadBusy();
  }

  const inputCls =
    "h-12 rounded-xl border border-line px-3 text-base outline-none focus:border-ink";

  if (rooms.length === 0)
    return (
      <main className="mx-auto w-full max-w-3xl px-6 py-16">
        <h1 className="font-display text-3xl font-bold">Alquiler de salas</h1>
        <p className="mt-4 text-muted">Pronto podrás reservar una sala aquí.</p>
      </main>
    );

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6">
      <h1 className="font-display text-3xl font-bold sm:text-4xl">
        Alquiler de salas
      </h1>
      <p className="mt-2 max-w-2xl text-base leading-relaxed text-muted">
        Para ensayar, grabar o dar tu propia clase. Elige sala, día y horas:
        solo ves lo que está libre.
      </p>

      <div className="mt-6 flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[3_1_600px] flex-col gap-6">
          <section aria-labelledby="h-sala" className="flex flex-col gap-3">
            <h2 id="h-sala" className="text-lg font-bold">
              1. ¿Qué sala?
            </h2>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
              {rooms.map((r) => {
                const on = r.id === roomId;
                return (
                  <button
                    key={r.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setRoomId(r.id);
                      setStart(null);
                      setStep("choose");
                    }}
                    className={`flex flex-col gap-1 overflow-hidden rounded-2xl text-left ${on ? "border-2 border-ink bg-ink text-white" : "border border-line bg-white hover:border-ink"}`}
                  >
                    {r.photos[0] && (
                      // eslint-disable-next-line @next/next/no-img-element -- fotos de Supabase Storage
                      <img
                        src={r.photos[0]}
                        alt=""
                        className="h-36 w-full object-cover"
                      />
                    )}
                    <span className="flex flex-col gap-1 p-4 pt-3">
                      <span className="font-bold">{r.name}</span>
                      <span
                        className={`text-xs ${on ? "text-white/75" : "text-muted"}`}
                      >
                        {[
                          r.size_m2
                            ? `${String(r.size_m2).replace(".", ",")} m²`
                            : null,
                          r.capacity ? `hasta ${r.capacity} personas` : null,
                          hoursSummary(r, studio),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                      {r.description && (
                        <span
                          className={`text-xs ${on ? "text-white/75" : "text-muted"}`}
                        >
                          {r.description}
                        </span>
                      )}
                      <span className="mt-1 font-display text-xl font-bold">
                        {formatPrice(r.rent_price_cents, studio.currency)}
                        <span className="text-sm font-semibold"> / hora</span>
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {room && (room.photos.length > 0 || room.plan_url) && (
            <section
              aria-label={`Fotos de ${room.name}`}
              className="flex flex-col gap-2"
            >
              <div className="flex gap-2 overflow-x-auto pb-1">
                {room.photos.map((url, i) => (
                  <button
                    key={url}
                    type="button"
                    onClick={() => setZoom(url)}
                    className="shrink-0"
                    aria-label={`Ver foto ${i + 1}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- fotos de Supabase Storage */}
                    <img
                      src={url}
                      alt=""
                      className="h-28 w-40 rounded-xl object-cover sm:h-36 sm:w-52"
                    />
                  </button>
                ))}
                {room.plan_url &&
                  (room.plan_url.endsWith(".pdf") ? (
                    <a
                      href={room.plan_url}
                      target="_blank"
                      className="flex h-28 w-40 shrink-0 items-center justify-center rounded-xl border border-line bg-white text-sm font-bold sm:h-36 sm:w-52"
                    >
                      Ver plano (PDF)
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setZoom(room.plan_url)}
                      className="relative shrink-0"
                      aria-label="Ver plano"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- plano de Supabase Storage */}
                      <img
                        src={room.plan_url}
                        alt=""
                        className="h-28 w-40 rounded-xl border border-line bg-white object-contain sm:h-36 sm:w-52"
                      />
                      <span className="absolute bottom-1.5 left-1.5 rounded-md bg-ink/80 px-1.5 py-0.5 text-[11px] font-bold text-white">
                        Plano
                      </span>
                    </button>
                  ))}
              </div>
            </section>
          )}

          {zoom && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Imagen ampliada"
              onClick={() => setZoom(null)}
              className="fixed inset-0 z-50 flex items-center justify-center bg-ink/85 p-4"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- fotos de Supabase Storage */}
              <img
                src={zoom}
                alt=""
                className="max-h-full max-w-full rounded-xl bg-white object-contain"
              />
              <button
                type="button"
                onClick={() => setZoom(null)}
                className="absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-full bg-white text-lg font-bold"
                aria-label="Cerrar"
              >
                ✕
              </button>
            </div>
          )}

          {room && (
            <section aria-labelledby="h-dia" className="flex flex-col gap-3">
              <h2 id="h-dia" className="text-lg font-bold">
                2. ¿Qué día y cuánto tiempo?
              </h2>
              <div
                className="flex gap-2 overflow-x-auto pb-1"
                role="group"
                aria-label="Día"
              >
                {dayList.map((d) => {
                  const dd = Number(d.split("-")[2]);
                  const wd = new Date(`${d}T12:00:00Z`).toLocaleDateString(
                    "es-ES",
                    { weekday: "short", timeZone: "UTC" },
                  );
                  const ok = dayOk(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      disabled={!ok}
                      aria-pressed={day === d}
                      aria-label={formatDayLong(d)}
                      onClick={() => {
                        setDay(d);
                        setStart(null);
                        setStep("choose");
                      }}
                      className={`flex h-16 w-14 shrink-0 flex-col items-center justify-center rounded-xl text-xs font-semibold ${day === d ? "bg-ink text-white" : ok ? "bg-white" : "text-muted opacity-40"}`}
                    >
                      <span className="capitalize">{wd}</span>
                      <span className="text-base font-bold">{dd}</span>
                    </button>
                  );
                })}
              </div>
              <div
                className="flex flex-wrap gap-2"
                role="group"
                aria-label="Duración"
              >
                {durations.map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={minutes === m}
                    onClick={() => {
                      setMinutes(m);
                      setStart(null);
                    }}
                    className={`h-11 rounded-xl px-4 text-sm font-bold ${minutes === m ? "bg-ink text-white" : "border border-line bg-white"}`}
                  >
                    {durationLabel(m)}
                  </button>
                ))}
              </div>
            </section>
          )}

          {room && (
            <section aria-labelledby="h-hora" className="flex flex-col gap-3">
              <h2 id="h-hora" className="text-lg font-bold">
                3. ¿A qué hora empiezas?
              </h2>
              {starts === null ? (
                <p className="text-sm text-muted">Buscando horas libres…</p>
              ) : starts.length === 0 ? (
                <p className="rounded-2xl bg-white p-4 text-sm text-muted">
                  {dayOk(day)
                    ? `Ese día no queda un hueco de ${durationLabel(minutes)}. Prueba otro día o menos tiempo.`
                    : "Esta sala no se alquila ese día. Elige otro."}
                </p>
              ) : (
                <div
                  className="flex flex-wrap gap-2"
                  role="group"
                  aria-label="Hora de inicio"
                >
                  {starts.map((t) => (
                    <button
                      key={t}
                      type="button"
                      aria-pressed={start === t}
                      onClick={() => {
                        setStart(t);
                        setStep("choose");
                      }}
                      className={`h-11 rounded-xl px-4 text-sm font-bold ${start === t ? "bg-accent text-on-accent" : "border border-line bg-white"}`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              )}
              {taken.length > 0 && (
                <p className="text-xs text-muted">
                  Ocupada:{" "}
                  {taken
                    .map(
                      (b) => `${fromMin(b.from)}–${fromMin(b.to % (24 * 60))}`,
                    )
                    .join(", ")}
                </p>
              )}
            </section>
          )}

          {studio.rent_rules && (
            <section
              aria-labelledby="h-normas"
              className="rounded-2xl bg-white p-4"
            >
              <h2 id="h-normas" className="text-sm font-bold">
                Normas de la sala
              </h2>
              <p className="mt-1 whitespace-pre-line text-sm leading-relaxed text-muted">
                {studio.rent_rules}
              </p>
            </section>
          )}
        </div>

        <aside
          aria-label="Tu reserva"
          className="flex min-w-0 flex-[1_1_300px] flex-col gap-4 rounded-3xl bg-white p-5"
        >
          <h2 className="font-display text-xl font-bold">Tu reserva</h2>

          {step === "done" && done ? (
            <div className="flex flex-col gap-3">
              <div className="rounded-xl bg-ok-soft px-3 py-3 text-sm font-semibold text-ok-text">
                {done.status === "pending"
                  ? "¡Solicitud enviada! La escuela la confirmará pronto."
                  : "¡Reservada! La sala es tuya."}
              </div>
              <div className="text-sm">
                <b>{done.room_name}</b>
                <div className="text-muted first-letter:uppercase">
                  {when(done.starts_at)} – {until(done.ends_at)}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setStep("choose");
                  setDone(null);
                }}
                className="h-11 rounded-xl border border-line text-sm font-bold"
              >
                Reservar otra vez
              </button>
            </div>
          ) : (
            <>
              {!room ? (
                <p className="text-sm text-muted">Elige una sala.</p>
              ) : (
                <div className="flex flex-col gap-1 rounded-xl bg-paper px-3 py-2.5 text-sm">
                  <b>{room.name}</b>
                  <span className="inline-block first-letter:uppercase">
                    {formatDayLong(day)}
                  </span>
                  <span className="text-muted">
                    {start
                      ? `${start} – ${fromMin(toMin(start) + minutes)} · `
                      : ""}
                    {durationLabel(minutes)}
                  </span>
                </div>
              )}

              {room && (
                <div className="flex items-baseline justify-between border-t border-line pt-3">
                  <span className="text-sm font-semibold">Precio</span>
                  <span className="font-display text-3xl font-bold">
                    {formatPrice(price, studio.currency)}
                  </span>
                </div>
              )}

              {room && start && step === "choose" && (
                <div className="flex flex-col gap-2">
                  <label htmlFor="rm-name" className="text-sm font-bold">
                    Tu nombre
                  </label>
                  <input
                    id="rm-name"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className={inputCls}
                  />
                  <label htmlFor="rm-phone" className="text-sm font-bold">
                    Teléfono
                  </label>
                  <input
                    id="rm-phone"
                    type="tel"
                    autoComplete="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className={inputCls}
                  />
                  <label htmlFor="rm-purpose" className="text-sm font-bold">
                    ¿Para qué?{" "}
                    <span className="font-normal text-muted">
                      (ensayo, clase, grabación…)
                    </span>
                  </label>
                  <input
                    id="rm-purpose"
                    value={purpose}
                    onChange={(e) => setPurpose(e.target.value)}
                    className={inputCls}
                  />
                </div>
              )}

              {step === "email" ? (
                <form onSubmit={onSendLink} className="flex flex-col gap-2">
                  <label htmlFor="rm-email" className="text-sm font-bold">
                    Tu email
                  </label>
                  <input
                    id="rm-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    className={inputCls}
                  />
                  <button
                    type="submit"
                    disabled={working}
                    className="h-13 rounded-2xl bg-accent font-bold text-on-accent disabled:opacity-40"
                  >
                    {working ? "Enviando…" : "Enviarme el enlace"}
                  </button>
                  <p className="text-xs text-muted">
                    Te enviamos un enlace para entrar, sin contraseña. Tu
                    elección se guarda.
                  </p>
                </form>
              ) : step === "sent" ? (
                <div className="rounded-xl bg-paper px-3 py-3 text-sm leading-relaxed">
                  Te hemos enviado un enlace a <b>{emailInput}</b>. Ábrelo en
                  este dispositivo para confirmar la reserva.
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onContinue}
                  disabled={!room || !start || working}
                  className="h-13 rounded-2xl bg-accent text-base font-bold text-on-accent disabled:opacity-40"
                >
                  {working
                    ? "Reservando…"
                    : email
                      ? studio.rent_requires_confirmation
                        ? "Enviar solicitud"
                        : "Reservar"
                      : "Continuar"}
                </button>
              )}

              {error && (
                <p className="rounded-xl bg-accent-soft px-3 py-2 text-sm font-semibold text-accent-text">
                  {error}
                </p>
              )}
              <p className="text-xs leading-relaxed text-muted">
                {studio.rent_requires_confirmation
                  ? "La escuela confirma cada reserva y te avisa. "
                  : ""}
                De momento pagas en la escuela.
              </p>
            </>
          )}

          {email && (
            <p className="text-xs text-muted">
              Has entrado como {email} ·{" "}
              <button
                type="button"
                onClick={() => sb?.auth.signOut()}
                className="underline"
              >
                Salir
              </button>
            </p>
          )}

          {mine.length > 0 && (
            <div className="flex flex-col gap-2 border-t border-line pt-3">
              <h3 className="text-sm font-bold">Tus reservas de sala</h3>
              {mine.map((b) => (
                <div
                  key={b.id}
                  className="flex items-start justify-between gap-2 rounded-xl bg-paper px-3 py-2 text-xs"
                >
                  <div>
                    <b className="text-sm">{b.room_name}</b>
                    <div className="first-letter:uppercase">
                      {when(b.starts_at)} – {until(b.ends_at)}
                    </div>
                    <div className="text-muted">
                      {b.status === "pending"
                        ? "Pendiente de confirmar"
                        : "Confirmada"}{" "}
                      · {formatPrice(b.price_cents, studio.currency)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => cancel(b)}
                    className="shrink-0 font-semibold underline"
                  >
                    Cancelar
                  </button>
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
