"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";
import { formatPrice } from "@/lib/pricing";
import { formatInTz, localDate, localToIso } from "@/lib/private";
import { durationLabel, hm, notifyRoom, type RentHours } from "@/lib/rooms";

type StudioLite = {
  id: string;
  slug: string;
  currency: string;
  timezone?: string | null;
};
type Room = {
  id: string;
  name: string;
  capacity: number | null;
  rentable: boolean;
  rent_price_cents: number;
  description: string | null;
  // Migración 0029 (si falta, vacíos)
  photos?: string[];
  plan_url?: string | null;
  size_m2?: number | null;
  rent_open?: string | null;
  rent_close?: string | null;
  rent_days?: number[] | null;
  // Migración 0030: horario semanal por días
  rent_hours?: RentHours | null;
};
type Rules = {
  rent_open: string;
  rent_close: string;
  rent_min_minutes: number;
  rent_requires_confirmation: boolean;
  rent_rules: string | null;
};
type Booking = {
  id: string;
  room_id: string | null;
  room_name: string;
  starts_at: string;
  ends_at: string;
  user_id: string | null;
  guest_name: string | null;
  guest_email: string | null;
  guest_phone: string | null;
  purpose: string | null;
  status: string;
  price_cents: number;
};
type Sub = "reservas" | "salas" | "normas";

export default function RoomRental({
  sb,
  studio,
}: {
  sb: SupabaseClient;
  studio: StudioLite;
}) {
  const tz = studio.timezone || "Europe/Madrid";
  const [rooms, setRooms] = useState<Room[] | null>(null);
  const [rules, setRules] = useState<Rules | null>(null);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [sub, setSub] = useState<Sub>("reservas");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [r, s, b] = await Promise.all([
        sb
          .from("rooms")
          .select("id, name, capacity, rentable, rent_price_cents, description")
          .eq("studio_id", studio.id)
          .order("sort")
          .order("name"),
        sb
          .from("studios")
          .select(
            "rent_open, rent_close, rent_min_minutes, rent_requires_confirmation, rent_rules",
          )
          .eq("id", studio.id)
          .single(),
        sb
          .from("room_bookings")
          .select(
            "id, room_id, room_name, starts_at, ends_at, user_id, guest_name, guest_email, guest_phone, purpose, status, price_cents",
          )
          .eq("studio_id", studio.id)
          .neq("status", "cancelled")
          .gte("ends_at", new Date(Date.now() - 864e5).toISOString())
          .order("starts_at"),
      ]);
      const firstError = [r, s, b].find((x) => x.error)?.error;
      if (firstError)
        setError(
          firstError.message.includes("does not exist")
            ? "Falta ejecutar la migración 0027 en Supabase."
            : firstError.message,
        );
      const list = (r.data ?? []) as Room[];
      // Fotos, plano, metros y horario de cada sala (migración 0029)
      const extra = await sb
        .from("rooms")
        .select(
          "id, photos, plan_url, size_m2, rent_open, rent_close, rent_days",
        )
        .eq("studio_id", studio.id);
      if (!extra.error)
        for (const x of (extra.data ?? []) as Room[])
          Object.assign(list.find((y) => y.id === x.id) ?? {}, x);
      const hrs = await sb
        .from("rooms")
        .select("id, rent_hours")
        .eq("studio_id", studio.id);
      if (!hrs.error)
        for (const x of (hrs.data ?? []) as Room[])
          Object.assign(list.find((y) => y.id === x.id) ?? {}, x);
      setRooms(list);
      setRules((s.data as Rules) ?? null);
      setBookings((b.data ?? []) as Booking[]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRooms([]);
    }
  }, [sb, studio.id]);

  useEffect(() => {
    load();
  }, [load]);

  if (rooms === null) return <p className="text-muted">Cargando…</p>;

  const pending = bookings.filter((b) => b.status === "pending").length;
  const subs: [Sub, string][] = [
    ["reservas", pending ? `Reservas (${pending} por confirmar)` : "Reservas"],
    ["salas", "Salas y precios"],
    ["normas", "Horario y normas"],
  ];

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold sm:text-3xl">
          Alquiler de salas
        </h1>
        <a
          href={`/${studio.slug}/salas`}
          target="_blank"
          className="text-sm font-semibold underline"
        >
          Ver la página de alquiler ↗
        </a>
      </div>
      <div
        className="flex flex-wrap gap-1 rounded-xl bg-white p-1"
        role="tablist"
      >
        {subs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={sub === key}
            onClick={() => setSub(key)}
            className={`h-10 rounded-lg px-3 text-sm font-bold ${sub === key ? "bg-ink text-white" : ""}`}
          >
            {label}
          </button>
        ))}
      </div>
      {error && <ErrorBox text={error} />}
      {sub !== "salas" && !rooms.some((r) => r.rentable) && (
        <button
          type="button"
          onClick={() => setSub("salas")}
          className="rounded-2xl bg-accent-soft p-4 text-left text-sm font-semibold text-accent-text"
        >
          Primero elige en «Salas y precios» qué salas alquilas y a qué precio →
        </button>
      )}
      {sub === "reservas" && (
        <Bookings
          sb={sb}
          studio={studio}
          tz={tz}
          rooms={rooms}
          bookings={bookings}
          onChanged={load}
        />
      )}
      {sub === "salas" && (
        <RoomsSetup
          sb={sb}
          studio={studio}
          rooms={rooms}
          rules={rules}
          onChanged={load}
        />
      )}
      {sub === "normas" && rules && (
        <RulesBox sb={sb} studio={studio} rules={rules} onChanged={load} />
      )}
    </section>
  );
}

/* ── Reservas: por confirmar, próximas y apuntar una a mano ── */
function Bookings({
  sb,
  studio,
  tz,
  rooms,
  bookings,
  onChanged,
}: {
  sb: SupabaseClient;
  studio: StudioLite;
  tz: string;
  rooms: Room[];
  bookings: Booking[];
  onChanged: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const when = (ts: string) =>
    formatInTz(ts, tz, {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  const until = (ts: string) =>
    formatInTz(ts, tz, { hour: "2-digit", minute: "2-digit" });

  async function setStatus(b: Booking, status: "confirmed" | "cancelled") {
    if (
      status === "cancelled" &&
      !window.confirm(
        `¿Cancelar la reserva de ${b.guest_name || b.guest_email || "este cliente"}?`,
      )
    )
      return;
    setError(null);
    const { error } = await sb.rpc("staff_set_room_booking", {
      p_id: b.id,
      p_status: status,
    });
    if (error) setError(error.message);
    else
      notifyRoom(
        sb,
        b.id,
        status === "confirmed" ? "school_confirmed" : "school_cancelled",
        b.status === "pending",
      );
    onChanged();
  }

  return (
    <div className="flex flex-col gap-4">
      {!adding && (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="h-11 w-fit rounded-xl bg-accent px-4 text-sm font-bold text-on-accent"
        >
          + Apuntar una reserva
        </button>
      )}
      {adding && (
        <AddBooking
          sb={sb}
          tz={tz}
          currency={studio.currency}
          rooms={rooms}
          onDone={() => {
            setAdding(false);
            onChanged();
          }}
          onCancel={() => setAdding(false)}
        />
      )}
      {error && <ErrorBox text={error} />}
      {bookings.length === 0 ? (
        <p className="rounded-2xl bg-white p-5 text-muted">
          No hay reservas próximas.
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {bookings.map((b) => (
            <div
              key={b.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-4"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 font-bold">
                  <span className="inline-block first-letter:uppercase">
                    {when(b.starts_at)} – {until(b.ends_at)}
                  </span>
                  <span className="text-sm font-semibold text-muted">
                    · {b.room_name}
                  </span>
                  {b.status === "pending" && (
                    <span className="rounded-md bg-[#fdf0e2] px-1.5 py-0.5 text-[11px] font-bold text-few-text">
                      Por confirmar
                    </span>
                  )}
                </div>
                <div className="text-sm">
                  {b.guest_name || b.guest_email || "—"}
                  {b.guest_phone && (
                    <span className="text-muted"> · {b.guest_phone}</span>
                  )}
                  {b.guest_email && b.guest_name && (
                    <span className="text-muted"> · {b.guest_email}</span>
                  )}
                </div>
                <div className="text-xs text-muted">
                  {b.purpose ? `${b.purpose} · ` : ""}
                  {formatPrice(b.price_cents, studio.currency)} · se paga en la
                  escuela
                </div>
              </div>
              <div className="flex gap-2">
                {b.status === "pending" && (
                  <button
                    type="button"
                    onClick={() => setStatus(b, "confirmed")}
                    className="h-10 rounded-xl bg-ink px-4 text-sm font-bold text-white"
                  >
                    Confirmar
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setStatus(b, "cancelled")}
                  className="h-10 rounded-xl border border-line px-4 text-sm font-bold"
                >
                  {b.status === "pending" ? "Rechazar" : "Cancelar"}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function AddBooking({
  sb,
  tz,
  currency,
  rooms,
  onDone,
  onCancel,
}: {
  sb: SupabaseClient;
  tz: string;
  currency: string;
  rooms: Room[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const [roomId, setRoomId] = useState(
    rooms.find((r) => r.rentable)?.id ?? rooms[0]?.id ?? "",
  );
  const [date, setDate] = useState(localDate(tz, 1));
  const [time, setTime] = useState("10:00");
  const [minutes, setMinutes] = useState("60");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [purpose, setPurpose] = useState("");
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const room = rooms.find((r) => r.id === roomId);
  const auto = room
    ? Math.round((room.rent_price_cents * Number(minutes || 0)) / 60)
    : 0;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const { data: newId, error } = await sb.rpc("admin_book_room", {
      p_room: roomId,
      p_start: localToIso(date, time, tz),
      p_minutes: Number(minutes),
      p_name: name,
      p_phone: phone,
      p_email: email,
      p_purpose: purpose,
      p_price_cents:
        price === "" ? null : Math.round(Number(price.replace(",", ".")) * 100),
    });
    setBusy(false);
    if (error) setError(error.message);
    else {
      // Si dejó email, el cliente recibe la confirmación con cómo pagar
      if (email.trim()) notifyRoom(sb, newId as string, "requested");
      onDone();
    }
  }

  if (rooms.length === 0)
    return <ErrorBox text="Primero añade tus salas en Clases → Salas." />;

  return (
    <form
      onSubmit={save}
      className="flex flex-col gap-3 rounded-2xl bg-white p-5"
    >
      <h2 className="text-base font-bold">Nueva reserva</h2>
      <div className="flex flex-wrap gap-3">
        <Field label="Sala">
          <select
            value={roomId}
            onChange={(e) => setRoomId(e.target.value)}
            className={`${inputCls} w-40`}
          >
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Día">
          <input
            type="date"
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className={`${inputCls} w-44`}
          />
        </Field>
        <Field label="Hora">
          <TimeSelect value={time} onChange={setTime} />
        </Field>
        <Field label="Duración (min)">
          <input
            type="number"
            min={15}
            max={1440}
            step={15}
            required
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            className={`${inputCls} w-28`}
          />
        </Field>
        <Field label={`Precio (${currency})`}>
          <input
            inputMode="decimal"
            value={price}
            placeholder={String(auto / 100)}
            onChange={(e) => setPrice(e.target.value)}
            className={`${inputCls} w-28`}
          />
        </Field>
      </div>
      <div className="flex flex-wrap gap-3">
        <Field label="Nombre">
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={`${inputCls} w-48`}
          />
        </Field>
        <Field label="Teléfono">
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className={`${inputCls} w-40`}
          />
        </Field>
        <Field label="Email">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={`${inputCls} w-56`}
          />
        </Field>
        <Field label="Para qué">
          <input
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            className={`${inputCls} w-48`}
          />
        </Field>
      </div>
      {error && <ErrorBox text={error} />}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={busy}
          className="h-11 rounded-xl bg-ink px-5 text-sm font-bold text-white disabled:opacity-40"
        >
          {busy ? "Guardando…" : "Guardar reserva"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="h-11 rounded-xl border border-line px-4 text-sm font-bold"
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}

/* ── Qué salas se alquilan y a qué precio ── */
function RoomsSetup({
  sb,
  studio,
  rooms,
  rules,
  onChanged,
}: {
  sb: SupabaseClient;
  studio: StudioLite;
  rooms: Room[];
  rules: Rules | null;
  onChanged: () => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">
        Son las salas de tu escuela, las mismas que eliges para cada clase en
        «Clases». Marca las que alquilas y pon su precio. Las horas de tus
        clases en grupo se bloquean solas: nadie puede reservar la sala mientras
        hay clase.
      </p>
      {rooms.map((r) => (
        <RoomRow
          key={r.id}
          sb={sb}
          studio={studio}
          room={r}
          rules={rules}
          onChanged={onChanged}
        />
      ))}
      <AddRoom
        sb={sb}
        studio={studio}
        count={rooms.length}
        onChanged={onChanged}
      />
    </div>
  );
}

function AddRoom({
  sb,
  studio,
  count,
  onChanged,
}: {
  sb: SupabaseClient;
  studio: StudioLite;
  count: number;
  onChanged: () => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const { error } = await sb.from("rooms").insert({
      studio_id: studio.id,
      name: name.trim() || `Sala ${count + 1}`,
      rentable: true,
    });
    if (error) setError(error.message);
    else {
      setName("");
      onChanged();
    }
  }
  return (
    <form
      onSubmit={add}
      className="flex flex-col gap-2 rounded-2xl border border-dashed border-line p-4"
    >
      <div className="flex flex-wrap items-end gap-3">
        <Field label={count ? "Añadir otra sala" : "Añade tu primera sala"}>
          <input
            value={name}
            placeholder={`Sala ${count + 1}`}
            onChange={(e) => setName(e.target.value)}
            className={`${inputCls} w-56`}
          />
        </Field>
        <button
          type="submit"
          className="h-11 rounded-xl bg-accent px-4 text-sm font-bold text-on-accent"
        >
          + Añadir sala
        </button>
      </div>
      <p className="text-xs text-muted">
        Para cambiar el nombre o borrar una sala, ve a Clases → Salas.
      </p>
      {error && <ErrorBox text={error} />}
    </form>
  );
}

const WEEKDAYS = ["L", "M", "X", "J", "V", "S", "D"];

function RoomRow({
  sb,
  studio,
  room,
  rules,
  onChanged,
}: {
  sb: SupabaseClient;
  studio: StudioLite;
  room: Room;
  rules: Rules | null;
  onChanged: () => void;
}) {
  const [rentable, setRentable] = useState(room.rentable);
  const [price, setPrice] = useState(
    room.rent_price_cents ? String(room.rent_price_cents / 100) : "",
  );
  const [capacity, setCapacity] = useState(
    room.capacity ? String(room.capacity) : "",
  );
  const [size, setSize] = useState(room.size_m2 ? String(room.size_m2) : "");
  const [description, setDescription] = useState(room.description ?? "");
  const [hours, setHours] = useState<RentHours>(room.rent_hours ?? []);
  const hasHours = room.rent_hours !== undefined;
  const [photos, setPhotos] = useState<string[]>(room.photos ?? []);
  const [plan, setPlan] = useState<string | null>(room.plan_url ?? null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hasExtra = room.photos !== undefined;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const bad = hours.find((h) => !h.d.length || h.from >= h.to);
    if (bad) {
      setError(
        bad.d.length
          ? "En cada franja, la hora de inicio tiene que ser antes que la de fin."
          : "Elige los días de cada franja.",
      );
      return;
    }
    const base = {
      rentable,
      rent_price_cents: Math.round(Number(price.replace(",", ".") || 0) * 100),
      capacity: capacity === "" ? null : Number(capacity),
      description: description.trim() || null,
    };
    const { error } = await sb
      .from("rooms")
      .update(
        hasExtra
          ? {
              ...base,
              size_m2: size === "" ? null : Number(size.replace(",", ".")),
              ...(hasHours ? { rent_hours: hours.length ? hours : null } : {}),
            }
          : base,
      )
      .eq("id", room.id);
    if (error) setError(error.message);
    else {
      setMsg("Guardado ✓");
      setTimeout(() => setMsg(null), 1500);
      onChanged();
    }
  }

  async function upload(file: File) {
    if (
      !["image/png", "image/jpeg", "image/webp", "application/pdf"].includes(
        file.type,
      )
    )
      throw new Error(
        "Sube imágenes en JPG, PNG o WebP (el plano también puede ser PDF).",
      );
    if (file.size > 5 * 1024 * 1024)
      throw new Error("Cada archivo puede pesar hasta 5 MB.");
    const ext =
      file.type === "application/pdf"
        ? "pdf"
        : file.type.split("/")[1].replace("jpeg", "jpg");
    const path = `${studio.id}/${room.id}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
    const up = await sb.storage
      .from("rooms")
      .upload(path, file, { contentType: file.type });
    if (up.error) throw new Error(up.error.message);
    return sb.storage.from("rooms").getPublicUrl(path).data.publicUrl;
  }

  function removeStored(url: string) {
    const marker = "/object/public/rooms/";
    if (url.includes(marker))
      sb.storage.from("rooms").remove([url.split(marker)[1]]);
  }

  async function addPhotos(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!files.length) return;
    setError(null);
    setBusy(true);
    try {
      const urls: string[] = [];
      for (const f of files) {
        if (f.type === "application/pdf")
          throw new Error("Las fotos tienen que ser imágenes.");
        urls.push(await upload(f));
      }
      const next = [...photos, ...urls].slice(0, 12);
      const { error } = await sb
        .from("rooms")
        .update({ photos: next })
        .eq("id", room.id);
      if (error) throw new Error(error.message);
      setPhotos(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  }

  async function removePhoto(url: string) {
    const next = photos.filter((p) => p !== url);
    const { error } = await sb
      .from("rooms")
      .update({ photos: next })
      .eq("id", room.id);
    if (error) return setError(error.message);
    setPhotos(next);
    removeStored(url);
  }

  async function setPlanFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const url = await upload(file);
      const { error } = await sb
        .from("rooms")
        .update({ plan_url: url })
        .eq("id", room.id);
      if (error) throw new Error(error.message);
      if (plan) removeStored(plan);
      setPlan(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setBusy(false);
  }

  async function removePlan() {
    if (!plan) return;
    const { error } = await sb
      .from("rooms")
      .update({ plan_url: null })
      .eq("id", room.id);
    if (error) return setError(error.message);
    removeStored(plan);
    setPlan(null);
  }

  return (
    <form
      onSubmit={save}
      className="flex flex-col gap-4 rounded-2xl bg-white p-5"
    >
      <label className="flex items-center gap-3 text-base font-bold">
        <input
          type="checkbox"
          checked={rentable}
          onChange={(e) => setRentable(e.target.checked)}
          className="h-5 w-5 accent-[var(--color-ink)]"
        />
        {room.name}
        <span className="text-sm font-semibold text-muted">
          {rentable ? "se alquila" : "no se alquila"}
        </span>
      </label>
      {rentable && (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <Field label={`Precio por hora (${studio.currency})`}>
              <input
                required
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className={`${inputCls} w-36`}
              />
            </Field>
            {hasExtra && (
              <Field label="Tamaño (m²)">
                <input
                  inputMode="decimal"
                  value={size}
                  onChange={(e) => setSize(e.target.value)}
                  className={`${inputCls} w-28`}
                />
              </Field>
            )}
            <Field label="Personas (máx.)">
              <input
                type="number"
                min={1}
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
                className={`${inputCls} w-28`}
              />
            </Field>
            <Field label="Descripción corta">
              <input
                value={description}
                placeholder="Espejos, suelo de madera, equipo de sonido"
                onChange={(e) => setDescription(e.target.value)}
                className={`${inputCls} w-72`}
              />
            </Field>
          </div>

          {hasExtra ? (
            <>
              {hasHours ? (
                <HoursEditor
                  value={hours}
                  onChange={setHours}
                  general={
                    rules
                      ? `${hm(rules.rent_open)}–${hm(rules.rent_close)}`
                      : null
                  }
                />
              ) : (
                <p className="text-xs text-muted">
                  Para el horario de alquiler por días, ejecuta la migración
                  0030.
                </p>
              )}

              <div className="flex flex-col gap-2">
                <span className="text-xs font-bold text-muted">
                  Fotos (hasta 12)
                </span>
                <div className="flex flex-wrap gap-2">
                  {photos.map((url) => (
                    <div key={url} className="relative">
                      {/* eslint-disable-next-line @next/next/no-img-element -- fotos de Supabase Storage */}
                      <img
                        src={url}
                        alt=""
                        className="h-24 w-32 rounded-xl object-cover"
                      />
                      <button
                        type="button"
                        onClick={() => removePhoto(url)}
                        aria-label="Quitar foto"
                        className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-ink/80 text-xs text-white"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                  <label className="flex h-24 w-32 cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed border-line text-xs font-bold text-muted hover:border-ink">
                    {busy ? "Subiendo…" : "+ Añadir fotos"}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      multiple
                      onChange={addPhotos}
                      disabled={busy}
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <span className="text-xs font-bold text-muted">
                  Plano de la sala (imagen o PDF)
                </span>
                <div className="flex flex-wrap items-center gap-3">
                  {plan &&
                    (plan.endsWith(".pdf") ? (
                      <a
                        href={plan}
                        target="_blank"
                        className="text-sm font-bold underline"
                      >
                        Ver plano (PDF)
                      </a>
                    ) : (
                      // eslint-disable-next-line @next/next/no-img-element -- plano de Supabase Storage
                      <img
                        src={plan}
                        alt="Plano"
                        className="h-24 rounded-xl border border-line object-contain"
                      />
                    ))}
                  <label className="inline-flex h-11 cursor-pointer items-center rounded-xl border border-line px-4 text-sm font-bold">
                    {plan ? "Cambiar plano" : "Subir plano"}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,application/pdf"
                      onChange={setPlanFile}
                      disabled={busy}
                      className="sr-only"
                    />
                  </label>
                  {plan && (
                    <button
                      type="button"
                      onClick={removePlan}
                      className="text-sm text-muted underline"
                    >
                      Quitar plano
                    </button>
                  )}
                </div>
              </div>
            </>
          ) : (
            <p className="text-xs text-muted">
              Para fotos, plano y horario propio de cada sala, ejecuta la
              migración 0029.
            </p>
          )}
        </>
      )}
      <button
        type="submit"
        className="h-11 w-fit rounded-xl bg-ink px-4 text-sm font-bold text-white"
      >
        {msg ?? "Guardar"}
      </button>
      {error && <ErrorBox text={error} />}
    </form>
  );
}

/* ── Horario, duración mínima, confirmación y normas ── */
function RulesBox({
  sb,
  studio,
  rules,
  onChanged,
}: {
  sb: SupabaseClient;
  studio: StudioLite;
  rules: Rules;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(hm(rules.rent_open));
  const [close, setClose] = useState(hm(rules.rent_close));
  const [min, setMin] = useState(String(rules.rent_min_minutes));
  const [confirm, setConfirm] = useState(rules.rent_requires_confirmation);
  const [text, setText] = useState(rules.rent_rules ?? "");
  const [payInfo, setPayInfo] = useState<string | null>(null); // null = falta la migración 0031
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    sb.from("studios")
      .select("rent_payment_info")
      .eq("id", studio.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!error)
          setPayInfo(
            (data as { rent_payment_info: string | null } | null)
              ?.rent_payment_info ?? "",
          );
      });
  }, [sb, studio.id]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const { error } = await sb
      .from("studios")
      .update({
        rent_open: open,
        rent_close: close,
        rent_min_minutes: Number(min),
        rent_requires_confirmation: confirm,
        rent_rules: text.trim() || null,
      })
      .eq("id", studio.id);
    if (!error && payInfo !== null) {
      const r = await sb
        .from("studios")
        .update({ rent_payment_info: payInfo.trim() || null })
        .eq("id", studio.id);
      if (r.error) return setError(r.error.message);
    }
    if (error) setError(error.message);
    else {
      setMsg("Guardado ✓");
      setTimeout(() => setMsg(null), 1500);
      onChanged();
    }
  }

  return (
    <form
      onSubmit={save}
      className="flex max-w-3xl flex-col gap-4 rounded-2xl bg-white p-5"
    >
      <div className="flex flex-wrap items-end gap-3">
        <p className="w-full text-xs text-muted">
          Vale para las salas sin horario propio (lo pones en «Salas y
          precios»).
        </p>
        <Field label="Horario general: desde">
          <TimeSelect value={open} onChange={setOpen} />
        </Field>
        <Field label="hasta">
          <TimeSelect value={close} onChange={setClose} />
        </Field>
        <Field label="Mínimo">
          <select
            value={min}
            onChange={(e) => setMin(e.target.value)}
            className={`${inputCls} w-36`}
          >
            {[30, 60, 90, 120, 180].map((m) => (
              <option key={m} value={m}>
                {durationLabel(m)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-xs font-bold text-muted">
          Cuando alguien reserva
        </legend>
        {[
          [
            true,
            "La escuela confirma cada reserva",
            "El cliente envía una solicitud; tú la confirmas o la rechazas y le llega un aviso.",
          ],
          [
            false,
            "Se reserva al momento",
            "Si la hora está libre, queda reservada sin esperar.",
          ],
        ].map(([value, title, hint]) => (
          <label
            key={String(value)}
            className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-3"
          >
            <input
              type="radio"
              name="rent-confirm"
              checked={confirm === value}
              onChange={() => setConfirm(value as boolean)}
              className="mt-1"
            />
            <span>
              <span className="block text-sm font-bold">{title as string}</span>
              <span className="block text-xs text-muted">{hint as string}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <Field label="Normas de la sala (se ven en la página de alquiler)">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={4}
          placeholder="Calzado limpio. Deja la sala como la encontraste. Cancelaciones con 24 h de antelación."
          className="rounded-xl border border-line bg-white p-3 text-sm font-normal text-ink outline-none focus:border-ink"
        />
      </Field>
      {payInfo !== null ? (
        <Field label="Cómo se paga (sale en el email de confirmación)">
          <textarea
            value={payInfo}
            onChange={(e) => setPayInfo(e.target.value)}
            rows={3}
            placeholder="Bizum al 600 000 000 o transferencia a ES00 0000 0000 0000 0000 0000, con tu nombre y la fecha. También en recepción."
            className="rounded-xl border border-line bg-white p-3 text-sm font-normal text-ink outline-none focus:border-ink"
          />
          <span className="font-normal">
            Vacío = «pago en la escuela, antes de empezar». Cuando activemos el
            pago online, el email llevará el enlace de pago.
          </span>
        </Field>
      ) : (
        <p className="text-xs text-muted">
          Para escribir cómo se paga, ejecuta la migración 0031.
        </p>
      )}
      <button
        type="submit"
        className="h-11 w-fit rounded-xl bg-ink px-5 text-sm font-bold text-white"
      >
        {msg ?? "Guardar"}
      </button>
      {error && <ErrorBox text={error} />}
    </form>
  );
}

/* ── Horario semanal de una sala: franjas «días + desde–hasta» ── */
function HoursEditor({
  value,
  onChange,
  general,
}: {
  value: RentHours;
  onChange: (v: RentHours) => void;
  general: string | null;
}) {
  const set = (i: number, patch: Partial<RentHours[number]>) =>
    onChange(value.map((h, k) => (k === i ? { ...h, ...patch } : h)));
  const used = new Set(value.flatMap((h) => h.d));
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-bold text-muted">
        Cuándo se alquila esta sala
      </span>
      <span className="text-xs text-muted">
        Los días en <b className="rounded bg-ink px-1 text-white">negro</b>{" "}
        están elegidos; los grises, no.
      </span>
      {value.length === 0 && (
        <p className="rounded-xl bg-paper px-3 py-2 text-sm">
          Todos los días con el horario general{general ? ` (${general})` : ""}.
          Añade franjas si esta sala tiene su propio horario.
        </p>
      )}
      {value.map((h, i) => (
        <div
          key={i}
          className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-2"
        >
          <div className="flex gap-1" role="group" aria-label="Días">
            {WEEKDAYS.map((d, k) => {
              const on = h.d.includes(k + 1);
              return (
                <button
                  key={d}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    set(i, {
                      d: on
                        ? h.d.filter((x) => x !== k + 1)
                        : [...h.d, k + 1].sort((a, b) => a - b),
                    })
                  }
                  className={`h-10 w-9 rounded-lg text-sm font-bold ${on ? "bg-ink text-white shadow-sm" : "bg-[#ece7e1] text-[#b3aca4]"}`}
                >
                  {d}
                </button>
              );
            })}
          </div>
          <TimeSelect
            value={h.from}
            onChange={(v) => set(i, { from: v })}
            label="Desde"
          />
          <span className="text-sm">a</span>
          <TimeSelect
            value={h.to}
            onChange={(v) => set(i, { to: v })}
            label="Hasta"
          />
          <button
            type="button"
            onClick={() => onChange(value.filter((_, k) => k !== i))}
            aria-label="Quitar franja"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-muted hover:bg-accent-soft hover:text-accent-text"
          >
            ✕
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() =>
          onChange([
            ...value,
            {
              d: value.length
                ? [1, 2, 3, 4, 5, 6, 7].filter((x) => !used.has(x))
                : [1, 2, 3, 4, 5, 6, 7],
              from: "09:00",
              to: "18:00",
            },
          ])
        }
        className="h-10 w-fit rounded-xl border border-dashed border-line px-3 text-sm font-bold"
      >
        + Añadir franja
      </button>
      <span className="text-xs text-muted">
        Ej.: L, X de 9:00 a 19:00 y el resto de días de 9:00 a 16:00. Dos
        franjas el mismo día también valen (mañana y tarde). Las horas de tus
        clases en esta sala se bloquean solas.
      </span>
    </div>
  );
}

const TIMES = Array.from(
  { length: 48 },
  (_, i) =>
    `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`,
);

function TimeSelect({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  label?: string;
}) {
  const v = value.slice(0, 5);
  return (
    <select
      value={v}
      onChange={(e) => onChange(e.target.value)}
      aria-label={label}
      className={`${inputCls} w-28`}
    >
      {!TIMES.includes(v) && <option value={v}>{v}</option>}
      {TIMES.map((t) => (
        <option key={t} value={t}>
          {t}
        </option>
      ))}
    </select>
  );
}

/* ── Piezas comunes ── */
const inputCls =
  "h-11 w-full rounded-xl border border-line bg-white px-3 text-sm outline-none focus:border-ink";

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs font-bold text-muted">
      {label}
      {children}
    </label>
  );
}

function ErrorBox({ text }: { text: string }) {
  return (
    <p className="rounded-xl bg-accent-soft px-3 py-2 text-sm font-semibold text-accent-text">
      {text}
    </p>
  );
}
