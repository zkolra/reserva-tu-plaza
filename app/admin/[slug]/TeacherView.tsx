"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useMemo, useState } from "react";
import InstallApp from "@/components/InstallApp";
import PasswordBox from "@/components/PasswordBox";
import StudioLogo from "@/components/StudioLogo";
import { formatDayLong, localDate } from "@/lib/private";
import { themeVars } from "@/lib/theme";

type StudioLite = {
  id: string;
  name: string;
  slug: string;
  accent_color: string;
  logo_url: string | null;
  timezone?: string | null;
  accent_gradient?: string | null;
};
type Row = {
  series_id: string;
  class_name: string;
  level: string | null;
  start_time: string;
  room: string | null;
  uses_roles: boolean;
  cancelled: boolean;
  user_id: string | null;
  person: string | null;
  role: "leader" | "follower" | "none";
  both_roles: boolean;
  kind: "abono" | "prueba" | "recupera" | null;
  going: boolean | null;
  absent: boolean;
  present: boolean | null;
};

const ROLE: Record<string, string> = { leader: "Leader", follower: "Follower" };

function addDays(iso: string, n: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Cabinet del profesor: solo sus clases del día; pasa lista tocando el nombre. */
export default function TeacherView({
  sb,
  studio,
  email,
  previewTeacher,
}: {
  sb: SupabaseClient;
  studio: StudioLite;
  email: string | null;
  /** La escuela mira la pantalla de un profe («Ver como profe»): solo lectura */
  previewTeacher?: string;
}) {
  const tz = studio.timezone || "Europe/Madrid";
  const today = localDate(tz);
  const [date, setDate] = useState(today);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setRows(null);
    const { data, error } = await sb.rpc("teacher_day", {
      p_studio: studio.id,
      p_date: date,
      ...(previewTeacher ? { p_teacher: previewTeacher } : {}),
    });
    if (error) setError(error.message);
    setRows((data ?? []) as Row[]);
  }, [sb, studio.id, date, previewTeacher]);

  useEffect(() => {
    load();
  }, [load]);

  const classes = useMemo(() => {
    const map = new Map<string, { info: Row; people: Row[] }>();
    for (const r of rows ?? []) {
      if (!map.has(r.series_id)) map.set(r.series_id, { info: r, people: [] });
      if (r.user_id) map.get(r.series_id)!.people.push(r);
    }
    return [...map.values()];
  }, [rows]);

  const [teacherName, setTeacherName] = useState<string | null>(null);
  const [tab, setTab] = useState<"clases" | "cuenta">("clases");
  useEffect(() => {
    if (!previewTeacher) return;
    sb.from("teachers")
      .select("name")
      .eq("id", previewTeacher)
      .maybeSingle()
      .then(({ data }) =>
        setTeacherName((data as { name: string } | null)?.name ?? null),
      );
  }, [sb, previewTeacher]);

  async function toggle(r: Row) {
    if (!r.user_id || previewTeacher) return;
    const next = r.present === true ? null : true;
    setRows((list) =>
      (list ?? []).map((x) =>
        x.series_id === r.series_id && x.user_id === r.user_id
          ? { ...x, present: next }
          : x,
      ),
    );
    const { error } = await sb.rpc("teacher_set_attendance", {
      p_series: r.series_id,
      p_date: date,
      p_user: r.user_id,
      p_present: next,
    });
    if (error) {
      setError(error.message);
      load();
    }
  }

  const isFuture = date > today;

  return (
    <div
      style={themeVars(studio.accent_color, studio.accent_gradient)}
      className="flex flex-1 flex-col"
    >
      <header className="bg-ink text-white">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <StudioLogo name={studio.name} logoUrl={studio.logo_url} />
            <div>
              <div className="font-bold">{studio.name}</div>
              <div className="text-xs text-white/70">
                Profesor · {previewTeacher ? (teacherName ?? "") : email}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => sb.auth.signOut()}
            className="text-xs text-white/70 underline"
          >
            Salir
          </button>
        </div>
      </header>
      {previewTeacher && (
        <div className="bg-accent-soft">
          <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm">
            <span>
              <b>Vista de profesor{teacherName ? `: ${teacherName}` : ""}.</b>{" "}
              Así ve su cabinet (aquí solo mirar).
            </span>
            <a href={`/admin/${studio.slug}`} className="font-bold underline">
              Volver al panel
            </a>
          </div>
        </div>
      )}

      {!previewTeacher && (
        <nav aria-label="Secciones" className="bg-ink">
          <div className="mx-auto flex max-w-3xl gap-1 px-3 pb-2">
            {(
              [
                ["clases", "Mis clases"],
                ["cuenta", "Mi cuenta"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-current={tab === key ? "page" : undefined}
                onClick={() => setTab(key)}
                className={`h-10 rounded-xl px-3 text-sm font-bold ${tab === key ? "bg-white/15 text-white" : "text-white/70"}`}
              >
                {label}
              </button>
            ))}
          </div>
        </nav>
      )}

      {tab === "cuenta" && !previewTeacher ? (
        <TeacherAccount sb={sb} email={email} />
      ) : (
        <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6">
          <h1 className="font-display text-2xl font-bold sm:text-3xl">
            Mis clases
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setDate(addDays(date, -1))}
              aria-label="Día anterior"
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-white text-lg"
            >
              ‹
            </button>
            <input
              type="date"
              value={date}
              onChange={(e) => e.target.value && setDate(e.target.value)}
              aria-label="Día"
              className="h-11 rounded-xl border border-line bg-white px-3 text-sm font-semibold"
            />
            <button
              type="button"
              onClick={() => setDate(addDays(date, 1))}
              aria-label="Día siguiente"
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-line bg-white text-lg"
            >
              ›
            </button>
            {date !== today && (
              <button
                type="button"
                onClick={() => setDate(today)}
                className="text-sm font-semibold underline"
              >
                Hoy
              </button>
            )}
          </div>
          <p className="-mt-2 text-sm font-semibold text-muted first-letter:uppercase">
            {date === today ? "Hoy, " : ""}
            {formatDayLong(date)}
          </p>

          <InstallApp
            label="Instala tu cabinet en el móvil"
            hint="Abre la app en clase y toca a quien vino."
          />

          {error && (
            <p className="rounded-xl bg-accent-soft px-3 py-2 text-sm font-semibold text-accent-text">
              {error}
            </p>
          )}

          {rows === null ? (
            <p className="text-muted">Cargando…</p>
          ) : classes.length === 0 ? (
            <p className="rounded-2xl bg-white p-5 text-muted">
              No tienes clases este día.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap gap-4 text-xs font-semibold">
                <span className="flex items-center gap-1.5">
                  <i className="inline-block h-4 w-1 rounded bg-[#9a948c]" />
                  Apuntado
                </span>
                <span className="flex items-center gap-1.5 text-few-text">
                  <i className="inline-block h-4 w-1 rounded bg-[#c2570c]" />
                  Dijo que viene
                </span>
                <span className="flex items-center gap-1.5 text-ok-text">
                  <i className="inline-block h-4 w-1 rounded bg-[#1f8a55]" />
                  Vino
                </span>
              </div>
              {classes.map(({ info, people }) => {
                const active = people.filter((p) => !p.absent);
                const leaders = active.filter(
                  (p) => p.role === "leader",
                ).length;
                const followers = active.filter(
                  (p) => p.role === "follower",
                ).length;
                const coming = active.filter(
                  (p) => p.going === true || p.kind === "recupera",
                ).length;
                const present = people.filter((p) => p.present === true).length;
                return (
                  <section
                    key={info.series_id}
                    className={`overflow-hidden rounded-2xl bg-white ${info.cancelled ? "opacity-70" : ""}`}
                  >
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line p-4">
                      <span
                        className={`w-14 text-lg font-bold ${info.cancelled ? "line-through" : ""}`}
                      >
                        {info.start_time.slice(0, 5)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span
                          className={`block font-bold ${info.cancelled ? "line-through" : ""}`}
                        >
                          {info.class_name}
                        </span>
                        <span className="block text-xs text-muted">
                          {[info.level, info.room].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      <span className="w-full pl-[4.25rem] text-sm sm:w-auto sm:pl-0">
                        <b>{active.length}</b> apuntados
                        {coming > 0 && (
                          <span className="font-semibold text-few-text">
                            {" "}
                            · {coming} vienen
                          </span>
                        )}
                        {!isFuture && present > 0 && (
                          <span className="font-semibold text-ok-text">
                            {" "}
                            · {present} vinieron
                          </span>
                        )}
                        {info.uses_roles && (
                          <span className="block text-xs text-muted">
                            {leaders} leaders · {followers} followers
                          </span>
                        )}
                      </span>
                    </div>
                    {info.cancelled && (
                      <p className="bg-accent-soft px-4 py-2 text-sm font-bold text-accent-text">
                        Clase cancelada
                      </p>
                    )}
                    {people.length === 0 ? (
                      <p className="p-4 text-sm text-muted">Nadie apuntado.</p>
                    ) : (
                      <ul className="flex flex-col gap-1.5 p-3">
                        {people.map((p) => {
                          const color = p.present
                            ? "border-[#1f8a55] bg-ok-soft"
                            : p.going || p.kind === "recupera"
                              ? "border-[#c2570c] bg-[#fdf0e2]"
                              : "border-[#d6d0c9] bg-white";
                          return (
                            <li key={p.user_id}>
                              <button
                                type="button"
                                disabled={
                                  p.absent || isFuture || info.cancelled
                                }
                                onClick={() => toggle(p)}
                                className={`flex w-full flex-wrap items-center gap-2 rounded-xl border-l-4 px-3 py-2.5 text-left ${color} ${p.absent ? "opacity-50" : ""}`}
                              >
                                <span className="font-semibold">
                                  {p.person}
                                </span>
                                {ROLE[p.role] && (
                                  <span className="rounded-md bg-paper px-1.5 py-0.5 text-[11px] font-bold">
                                    {p.both_roles
                                      ? `Ambos · prefiere ${ROLE[p.role]}`
                                      : ROLE[p.role]}
                                  </span>
                                )}
                                {p.kind === "recupera" && (
                                  <span className="rounded-md bg-[#e6ecfb] px-1.5 py-0.5 text-[11px] font-bold text-[#2950c4]">
                                    Recupera
                                  </span>
                                )}
                                {p.kind === "prueba" && (
                                  <span className="rounded-md bg-[#e6ecfb] px-1.5 py-0.5 text-[11px] font-bold text-[#2950c4]">
                                    Clase de prueba
                                  </span>
                                )}
                                {p.absent && (
                                  <span className="rounded-md bg-paper px-1.5 py-0.5 text-[11px] font-bold text-muted">
                                    Avisó que no viene
                                  </span>
                                )}
                                {!p.absent &&
                                  p.going === true &&
                                  !p.present && (
                                    <span className="rounded-md bg-[#fdf0e2] px-1.5 py-0.5 text-[11px] font-bold text-few-text">
                                      Dijo que viene
                                    </span>
                                  )}
                                {p.present && (
                                  <span className="ml-auto text-sm font-bold text-ok-text">
                                    ✓ Vino
                                  </span>
                                )}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    {!isFuture && !info.cancelled && people.length > 0 && (
                      <p className="px-4 pb-3 text-xs text-muted">
                        Toca un nombre para marcar que vino; vuelve a tocar para
                        quitarlo.
                      </p>
                    )}
                  </section>
                );
              })}
            </>
          )}
        </main>
      )}
    </div>
  );
}

/** Mi cuenta del profesor: nombre y contraseña para entrar sin esperar el email. */
function TeacherAccount({
  sb,
  email,
}: {
  sb: SupabaseClient;
  email: string | null;
}) {
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    sb.auth.getUser().then(async ({ data }) => {
      if (!data.user) return;
      const { data: p } = await sb
        .from("profiles")
        .select("full_name")
        .eq("user_id", data.user.id)
        .maybeSingle();
      setName((p as { full_name: string | null } | null)?.full_name ?? "");
    });
  }, [sb]);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const { data } = await sb.auth.getUser();
    if (!data.user) return;
    const { error } = await sb
      .from("profiles")
      .upsert({ user_id: data.user.id, full_name: name.trim() || null });
    if (error) setError(error.message);
    else {
      setMsg("Guardado ✓");
      setTimeout(() => setMsg(null), 1500);
    }
  }
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 py-6">
      <h1 className="font-display text-2xl font-bold sm:text-3xl">Mi cuenta</h1>
      <PasswordBox
        sb={sb}
        email={email}
        title="Entrar con contraseña"
        text="Crea una contraseña y entra con tu email y contraseña, sin esperar el enlace. Tu navegador o el móvil pueden guardarla."
      />
      <form
        onSubmit={save}
        className="flex flex-col gap-3 rounded-2xl bg-white p-5"
      >
        <h2 className="text-base font-bold">Tu nombre</h2>
        <div className="flex flex-wrap items-end gap-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label="Tu nombre"
            className="h-11 w-64 rounded-xl border border-line bg-white px-3 text-sm outline-none focus:border-ink"
          />
          <button
            type="submit"
            className="h-11 rounded-xl bg-ink px-4 text-sm font-bold text-white"
          >
            {msg ?? "Guardar"}
          </button>
        </div>
        {error && (
          <p className="rounded-xl bg-accent-soft px-3 py-2 text-sm font-semibold text-accent-text">
            {error}
          </p>
        )}
      </form>
      <InstallApp
        label="Instala tu cabinet en el móvil"
        hint="Abre la app en clase y toca a quien vino."
      />
    </main>
  );
}
