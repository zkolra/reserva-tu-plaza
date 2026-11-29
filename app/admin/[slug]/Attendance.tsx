"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import InstallApp from "@/components/InstallApp";
import { useCallback, useEffect, useMemo, useState } from "react";
import { formatDayLong, localDate } from "@/lib/private";

type Series = {
  id: string;
  name: string;
  level: string | null;
  teachers: string | null;
  start_time: string;
  duration_min: number;
  uses_roles: boolean;
  capacity: number | null;
  capacity_leaders: number | null;
  capacity_followers: number | null;
  rooms: { name: string } | null;
};
type RosterRow = {
  series_id: string;
  user_id: string | null;
  membership_id: string | null;
  attendance_id: string | null;
  name: string;
  email: string | null;
  phone: string | null;
  role: "leader" | "follower" | "none";
  kind: "abono" | "prueba" | "visitante" | "recuperacion";
  present: boolean | null;
  /** Avisó con «No voy» (ausencia registrada) */
  absent?: boolean;
  /** Baila los dos roles */
  both?: boolean;
};

type Cancellation = { id: string; series_id: string | null; reason: string | null; date_from: string; date_to: string };

const hhmm = (t: string) => t.slice(0, 5);
const shortDay = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("es-ES", { day: "numeric", month: "short", timeZone: "UTC" });
};
const ROLE: Record<string, string> = { leader: "Leader", follower: "Follower", none: "" };

function addDays(iso: string, n: number) {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}
function isoWeekday(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() || 7;
}

export default function Attendance({ sb, studio }: { sb: SupabaseClient; studio: { id: string; timezone?: string | null } }) {
  const tz = studio.timezone || "Europe/Madrid";
  const today = localDate(tz);
  const [date, setDate] = useState(today);
  const [series, setSeries] = useState<Series[] | null>(null);
  const [roster, setRoster] = useState<RosterRow[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cancellations, setCancellations] = useState<Cancellation[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [rsvp, setRsvp] = useState<Record<string, boolean>>({});

  const load = useCallback(async () => {
    setError(null);
    const [s, r, c] = await Promise.all([
      sb
        .from("class_series")
        .select("id, name, level, teachers, start_time, duration_min, uses_roles, capacity, capacity_leaders, capacity_followers, rooms(name)")
        .eq("studio_id", studio.id)
        .eq("active", true)
        .eq("weekday", isoWeekday(date))
        .order("start_time"),
      sb.rpc("class_roster_day", { p_studio: studio.id, p_date: date }),
      sb
        .from("class_cancellations")
        .select("id, series_id, reason, date_from, date_to")
        .eq("studio_id", studio.id)
        .lte("date_from", date)
        .gte("date_to", date),
    ]);
    setCancellations((c.data ?? []) as Cancellation[]);
    const rv = await sb.from("class_rsvp").select("series_id, user_id, going").eq("studio_id", studio.id).eq("class_date", date);
    setRsvp(rv.error ? {} : Object.fromEntries((rv.data ?? []).map((x) => [`${x.series_id}|${x.user_id}`, x.going as boolean])));
    if (s.error || r.error) setError((s.error ?? r.error)!.message);
    setSeries((s.data ?? []) as unknown as Series[]);
    let rows = (r.data ?? []) as RosterRow[];
    // Recuperaciones y «Ambos» (migración 0026; si falta, se ignora)
    const ab = await sb
      .from("class_absences")
      .select("series_id, class_date, membership_id, user_id, role, used_series, used_date")
      .eq("studio_id", studio.id)
      .or(`class_date.eq.${date},used_date.eq.${date}`);
    if (!ab.error && ab.data) {
      const away = new Set(ab.data.filter((a) => a.class_date === date).map((a) => `${a.series_id}|${a.membership_id}`));
      rows = rows.map((x) => (x.membership_id && away.has(`${x.series_id}|${x.membership_id}`) ? { ...x, absent: true } : x));
      const rec = ab.data.filter((a) => a.used_date === date && a.used_series);
      if (rec.length) {
        const ids = rec.map((a) => a.user_id as string);
        const [pr, at] = await Promise.all([
          sb.from("profiles").select("user_id, full_name, email").in("user_id", ids),
          sb.from("class_attendance").select("series_id, user_id, present").eq("class_date", date).in("user_id", ids),
        ]);
        rows = rows.concat(
          rec.map((a) => {
            const p = (pr.data ?? []).find((x) => x.user_id === a.user_id);
            const att = (at.data ?? []).find((x) => x.user_id === a.user_id && x.series_id === a.used_series);
            return {
              series_id: a.used_series as string,
              user_id: a.user_id as string,
              membership_id: null,
              attendance_id: null,
              name: (p?.full_name as string) || (p?.email as string) || "Alumno",
              email: (p?.email as string) ?? null,
              phone: null,
              role: a.role as RosterRow["role"],
              kind: "recuperacion" as const,
              present: (att?.present as boolean | null) ?? null,
            };
          }),
        );
      }
    }
    const mids = rows.map((x) => x.membership_id).filter((x): x is string => !!x);
    if (mids.length) {
      const bm = await sb.from("memberships").select("id, both_roles").in("id", mids);
      if (!bm.error) {
        const set = new Set((bm.data ?? []).filter((x) => x.both_roles).map((x) => x.id as string));
        rows = rows.map((x) => (x.membership_id && set.has(x.membership_id) ? { ...x, both: true } : x));
      }
    }
    setRoster(rows);
  }, [sb, studio.id, date]);

  useEffect(() => {
    load();
  }, [load]);

  const bySeries = useMemo(() => {
    const map = new Map<string, RosterRow[]>();
    for (const row of roster) map.set(row.series_id, [...(map.get(row.series_id) ?? []), row]);
    return map;
  }, [roster]);

  // Cambio optimista: se ve al momento y luego se guarda
  async function mark(row: RosterRow, present: boolean | null) {
    setRoster((prev) => prev.map((r) => (r === row ? { ...r, present } : r)));
    if (row.kind === "visitante") {
      if (present === null || present === false) {
        if (!window.confirm(`¿Quitar a ${row.name} de la lista?`)) {
          load();
          return;
        }
        await sb.from("class_attendance").delete().eq("id", row.attendance_id);
      }
    } else {
      const { error } = await sb.rpc("set_attendance_v2", {
        p_series: row.series_id,
        p_date: date,
        p_user: row.user_id,
        p_membership: row.user_id ? null : row.membership_id,
        p_present: present,
      });
      if (error) setError(error.message);
    }
    load();
  }

  async function markAll(seriesId: string) {
    const rows = (bySeries.get(seriesId) ?? []).filter((r) => r.kind !== "visitante" && !r.absent && r.present !== true);
    setRoster((prev) => prev.map((r) => (rows.includes(r) ? { ...r, present: true } : r)));
    await Promise.all(
      rows.map((r) =>
        sb.rpc("set_attendance_v2", {
          p_series: seriesId,
          p_date: date,
          p_user: r.user_id,
          p_membership: r.user_id ? null : r.membership_id,
          p_present: true,
        }),
      ),
    );
    load();
  }

  async function addGuest(seriesId: string, name: string, role: string) {
    const { error } = await sb.rpc("add_attendance_guest", { p_series: seriesId, p_date: date, p_name: name, p_role: role });
    if (error) setError(error.message);
    load();
  }

  const isFuture = date > today;
  const closure = cancellations.find((c) => c.series_id === null) ?? null;
  const cancelledOf = (seriesId: string) => closure ?? cancellations.find((c) => c.series_id === seriesId) ?? null;

  async function cancelClass(seriesId: string, reason: string, notify: boolean) {
    setError(null);
    setNotice(null);
    const { error } = await sb
      .from("class_cancellations")
      .insert({ studio_id: studio.id, series_id: seriesId, date_from: date, date_to: date, reason: reason.trim() || null });
    if (error) {
      setError(error.message);
      return;
    }
    if (notify) {
      const { data: ses } = await sb.auth.getSession();
      const r = await fetch("/api/emails/cancelled", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${ses.session?.access_token ?? ""}` },
        body: JSON.stringify({ series: seriesId, date }),
      })
        .then((x) => x.json() as Promise<{ sent: number; reason?: string }>)
        .catch(() => ({ sent: 0, reason: "network" }));
      setNotice(
        r.sent > 0
          ? `Clase cancelada. Hemos avisado por email a ${r.sent} ${r.sent === 1 ? "alumno" : "alumnos"}.`
          : r.reason === "nobody"
            ? "Clase cancelada. Nadie apuntado tenía email."
            : `Clase cancelada, pero no se pudieron enviar los emails (${r.reason ?? "error"}).`,
      );
    } else setNotice("Clase cancelada.");
    load();
  }

  async function undoCancel(c: Cancellation) {
    if (!window.confirm("¿Volver a poner esta clase? Si avisaste a los alumnos, diles que sí hay clase.")) return;
    const { error } = await sb.from("class_cancellations").delete().eq("id", c.id);
    if (error) setError(error.message);
    setNotice(null);
    load();
  }

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold sm:text-3xl">Asistencia</h1>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => setDate(addDays(date, -1))} aria-label="Día anterior" className="flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-white text-lg">
            ‹
          </button>
          <input
            type="date"
            value={date}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            aria-label="Día"
            className="h-11 rounded-xl border border-line bg-white px-3 text-sm font-semibold"
          />
          <button type="button" onClick={() => setDate(addDays(date, 1))} aria-label="Día siguiente" className="flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-white text-lg">
            ›
          </button>
          {date !== today && (
            <button type="button" onClick={() => setDate(today)} className="ml-1 h-11 rounded-xl px-3 text-sm font-bold underline">
              Hoy
            </button>
          )}
        </div>
      </div>
      <p className="-mt-3 text-sm font-semibold first-letter:uppercase text-muted">
        {date === today ? "Hoy, " : ""}
        {formatDayLong(date)}
      </p>
      {error && <p className="rounded-xl bg-accent-soft px-3 py-2 text-sm font-semibold text-accent-text">{error}</p>}
      {notice && <p className="rounded-xl bg-ok-soft px-3 py-2 text-sm font-semibold text-ok-text">{notice}</p>}
      <InstallApp label="Instala el panel en tu móvil" hint="Para pasar lista en clase: abre la app, toca a quien vino." />
      {closure && (
        <p className="rounded-2xl border-2 border-ink bg-white p-4 text-sm">
          <b>Escuela cerrada{closure.reason ? `: ${closure.reason}` : ""}</b>
          <span className="text-muted">
            {" "}
            · {closure.date_from === closure.date_to ? shortDay(closure.date_from) : `${shortDay(closure.date_from)} – ${shortDay(closure.date_to)}`}. Se cambia en Ajustes → Días sin clase.
          </span>
        </p>
      )}

      {series === null ? (
        <p className="text-muted">Cargando…</p>
      ) : series.length === 0 ? (
        <p className="rounded-2xl bg-white p-5 text-muted">No hay clases este día.</p>
      ) : (
        <div className="flex flex-col gap-3">
          {series.map((s) => {
            const rows = bySeries.get(s.id) ?? [];
            const enrolled = rows;
            const leaders = rows.filter((r) => r.role === "leader").length;
            const followers = rows.filter((r) => r.role === "follower").length;
            const extra = rows.filter((r) => r.kind === "visitante").length;
            const present = rows.filter((r) => r.present === true).length;
            const cap = s.uses_roles ? (s.capacity_leaders ?? 0) + (s.capacity_followers ?? 0) : (s.capacity ?? 0);
            const isOpen = open === s.id;
            const cancelled = cancelledOf(s.id);
            return (
              <div key={s.id} className={`overflow-hidden rounded-2xl bg-white ${cancelled ? "opacity-70" : ""}`}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpen(isOpen ? null : s.id)}
                  className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 p-4 text-left hover:bg-paper sm:gap-x-6"
                >
                  <span className={`w-14 text-lg font-bold ${cancelled ? "line-through" : ""}`}>{hhmm(s.start_time)}</span>
                  <span className="min-w-0 flex-1 break-words">
                    <span className={`block font-bold ${cancelled ? "line-through" : ""}`}>{s.name}</span>
                    <span className="block text-xs text-muted">{[s.level, s.teachers, s.rooms?.name].filter(Boolean).join(" · ")}</span>
                  </span>
                  <span className="order-last w-full pl-[4.25rem] text-sm sm:order-none sm:w-auto sm:pl-0">
                    <b>{enrolled.length}</b>
                    <span className="text-muted">/{cap} apuntados</span>
                    {extra > 0 && <span className="text-muted"> · {extra} sin abono</span>}
                    {(() => {
                      const yes = rows.filter((r) => r.user_id && rsvp[`${s.id}|${r.user_id}`] === true).length;
                      return yes > 0 ? <span className="font-semibold text-few-text"> · {yes} vienen</span> : null;
                    })()}
                    {s.uses_roles && (
                      <span className="block text-xs text-muted">
                        {leaders} leaders · {followers} followers
                      </span>
                    )}
                  </span>
                  {cancelled && (
                    <span className="rounded-lg bg-accent-soft px-2.5 py-1 text-sm font-bold text-accent-text">Cancelada</span>
                  )}
                  {!isFuture && !cancelled && (
                    <span className={`rounded-lg px-2.5 py-1 text-sm font-bold ${present > 0 ? "bg-ok-soft text-ok-text" : "bg-paper text-muted"}`}>
                      {present} {present === 1 ? "presente" : "presentes"}
                    </span>
                  )}
                  <span aria-hidden="true" className="text-muted">
                    {isOpen ? "▴" : "▾"}
                  </span>
                </button>

                {isOpen && (
                  <CancelBar
                    cancelled={cancelled}
                    isClosure={!!closure}
                    canCancel={date >= today}
                    withEmail={rows.filter((r) => r.email).length}
                    onCancel={(reason, notify) => cancelClass(s.id, reason, notify)}
                    onUndo={() => cancelled && undoCancel(cancelled)}
                  />
                )}
                {isOpen && (
                  <Roster
                    rows={rows}
                    rsvpOf={(r) => (r.user_id ? rsvp[`${s.id}|${r.user_id}`] : undefined)}
                    canMark={!isFuture}
                    usesRoles={s.uses_roles}
                    onMark={mark}
                    onMarkAll={() => markAll(s.id)}
                    onAddGuest={(name, role) => addGuest(s.id, name, role)}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function CancelBar({
  cancelled,
  isClosure,
  canCancel,
  withEmail,
  onCancel,
  onUndo,
}: {
  cancelled: Cancellation | null;
  isClosure: boolean;
  canCancel: boolean;
  withEmail: number;
  onCancel: (reason: string, notify: boolean) => void;
  onUndo: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [notify, setNotify] = useState(true);

  if (cancelled)
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-accent-soft/40 px-4 py-3 text-sm">
        <span>
          <b>Clase cancelada</b>
          {cancelled.reason ? <span className="text-muted"> · {cancelled.reason}</span> : null}
        </span>
        {!isClosure && (
          <button type="button" onClick={onUndo} className="font-bold underline">
            Deshacer
          </button>
        )}
      </div>
    );
  if (!canCancel) return null;
  if (!asking)
    return (
      <div className="flex justify-end border-t border-line px-4 py-2">
        <button type="button" onClick={() => setAsking(true)} className="text-sm font-semibold text-muted underline hover:text-accent-text">
          Cancelar esta clase
        </button>
      </div>
    );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onCancel(reason, notify && withEmail > 0);
        setAsking(false);
      }}
      className="flex flex-col gap-3 border-t border-line bg-paper px-4 py-4"
    >
      <b className="text-sm">¿Cancelar solo esta clase de este día?</b>
      <input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Motivo (opcional), p. ej. «El profe está enfermo»"
        className="h-11 rounded-xl border border-line bg-white px-3 text-sm"
      />
      {withEmail > 0 && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} className="h-5 w-5" />
          Avisar por email a los apuntados ({withEmail})
        </label>
      )}
      <div className="flex gap-2">
        <button type="submit" className="h-11 rounded-xl bg-ink px-4 text-sm font-bold text-white">
          Cancelar la clase
        </button>
        <button type="button" onClick={() => setAsking(false)} className="h-11 rounded-xl border border-line bg-white px-4 text-sm font-bold">
          No, volver
        </button>
      </div>
    </form>
  );
}

function Roster({
  rows,
  canMark,
  usesRoles,
  onMark,
  onMarkAll,
  onAddGuest,
  rsvpOf,
}: {
  rsvpOf: (r: RosterRow) => boolean | undefined;
  rows: RosterRow[];
  canMark: boolean;
  usesRoles: boolean;
  onMark: (r: RosterRow, present: boolean | null) => void;
  onMarkAll: () => void;
  onAddGuest: (name: string, role: string) => void;
}) {
  const [guest, setGuest] = useState("");
  const [guestRole, setGuestRole] = useState("none");

  return (
    <div className="border-t border-line p-4">
      {rows.length > 0 && (
        <p className="mb-2 flex flex-wrap gap-3 text-xs text-muted">
          <span>▍Apuntado</span>
          <span className="text-few-text">▍Dijo que viene</span>
          <span className="text-ok-text">▍Vino</span>
          {canMark && <span>· Toca el nombre para marcar que vino</span>}
        </p>
      )}
      {rows.length === 0 ? (
        <p className="text-sm text-muted">Nadie apuntado todavía.</p>
      ) : (
        <ul className="flex flex-col">
          {rows.map((r) => (
            <li
              key={`${r.user_id ?? r.membership_id ?? r.attendance_id}`}
              className={`-mx-2 flex flex-wrap items-center gap-3 rounded-xl border-l-4 px-2 py-2.5 ${
                r.present === true
                  ? "border-ok bg-ok-soft"
                  : rsvpOf(r) === true || r.kind === "recuperacion"
                    ? "border-few bg-few/10"
                    : rsvpOf(r) === false || r.absent
                      ? "border-line opacity-60"
                      : "border-line"
              }`}
            >
              <span
                className={`min-w-0 flex-1 ${canMark ? "cursor-pointer" : ""}`}
                onClick={canMark ? () => onMark(r, r.present === true ? null : true) : undefined}
              >
                <span className="font-semibold">{r.name}</span>
                <span className="ml-2 inline-flex flex-wrap gap-1 align-middle">
                  {r.kind === "prueba" && <Badge tone="blue">Clase de prueba</Badge>}
                  {r.kind === "visitante" && <Badge tone="orange">Sin abono</Badge>}
                  {r.kind === "recuperacion" && <Badge tone="blue">Recupera</Badge>}
                  {r.absent && <Badge tone="gray">Avisó que no viene</Badge>}
                  {ROLE[r.role] && <Badge tone="gray">{r.both ? `Ambos · prefiere ${ROLE[r.role]}` : ROLE[r.role]}</Badge>}
                  {rsvpOf(r) === true && r.present !== true && <Badge tone="orange">Dijo que viene</Badge>}
                  {rsvpOf(r) === false && !r.absent && <Badge tone="gray">No viene</Badge>}
                </span>
                {(r.phone || r.email) && <span className="block text-xs text-muted">{[r.phone, r.email].filter(Boolean).join(" · ")}</span>}
              </span>
              {!canMark && r.kind === "visitante" && (
                <button type="button" onClick={() => onMark(r, null)} aria-label={`Quitar a ${r.name}`} className="h-11 rounded-xl px-3 text-muted hover:text-accent-text">
                  ✕
                </button>
              )}
              {canMark && (
                <span className="flex gap-1" role="group" aria-label={`Asistencia de ${r.name}`}>
                  <button
                    type="button"
                    aria-pressed={r.present === true}
                    onClick={() => onMark(r, r.present === true ? null : true)}
                    className={`h-11 rounded-xl px-4 text-sm font-bold ${r.present === true ? "bg-ok text-white" : "border border-line bg-white"}`}
                  >
                    ✓ Vino
                  </button>
                  {r.kind !== "visitante" && (
                    <button
                      type="button"
                      aria-pressed={r.present === false}
                      onClick={() => onMark(r, r.present === false ? null : false)}
                      className={`h-11 rounded-xl px-4 text-sm font-bold ${r.present === false ? "bg-ink text-white" : "border border-line bg-white"}`}
                    >
                      No vino
                    </button>
                  )}
                  {r.kind === "visitante" && (
                    <button type="button" onClick={() => onMark(r, null)} aria-label={`Quitar a ${r.name}`} className="h-11 rounded-xl px-3 text-muted hover:text-accent-text">
                      ✕
                    </button>
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {(
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!guest.trim()) return;
              onAddGuest(guest, guestRole);
              setGuest("");
            }}
            className="flex flex-wrap items-center gap-2"
          >
            <input
              value={guest}
              onChange={(e) => setGuest(e.target.value)}
              placeholder={canMark ? "Vino alguien sin abono" : "Apuntar a alguien sin abono"}
              aria-label="Nombre de alguien sin abono"
              className="h-11 w-56 rounded-xl border border-line px-3 text-sm outline-none focus:border-ink"
            />
            {usesRoles && (
              <select
                value={guestRole}
                onChange={(e) => setGuestRole(e.target.value)}
                aria-label="Rol"
                className="h-11 rounded-xl border border-line bg-white px-2 text-sm"
              >
                <option value="none">Rol</option>
                <option value="leader">Leader</option>
                <option value="follower">Follower</option>
              </select>
            )}
            <button type="submit" className="h-11 rounded-xl border border-line px-3 text-sm font-bold">
              + Añadir
            </button>
          </form>
          {canMark && rows.some((r) => r.kind !== "visitante" && r.present !== true) && (
            <button type="button" onClick={onMarkAll} className="h-11 rounded-xl bg-ink px-4 text-sm font-bold text-white">
              Todos vinieron
            </button>
          )}
        </div>
      )}
      {!canMark && (
        <p className="mt-2 text-xs text-muted">
          Puedes apuntar a alguien que vendrá (p. ej. a probar o pagó en efectivo). La asistencia se marca el día de la clase.
        </p>
      )}
    </div>
  );
}

function Badge({ tone, children }: { tone: "blue" | "orange" | "gray"; children: React.ReactNode }) {
  const cls =
    tone === "blue" ? "bg-[#e6ecfb] text-[#2950c4]" : tone === "orange" ? "bg-[#fdefd9] text-few-text" : "bg-paper text-muted";
  return <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold ${cls}`}>{children}</span>;
}
