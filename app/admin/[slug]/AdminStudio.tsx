"use client";

import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";
import { formatPrice, isFullPass, monthlyTiers, tierFor } from "@/lib/pricing";
import type { Plan as PublicPlan } from "@/lib/types";
import PasswordBox from "@/components/PasswordBox";
import type { SupabaseConfig } from "@/lib/useAccount";
import { useSession } from "@/lib/useSession";
import LoginForm from "../LoginForm";
import PrivateLessons from "./PrivateLessons";
import RoomRental from "./RoomRental";
import TeacherView from "./TeacherView";
import Attendance from "./Attendance";
import StudioLogo from "@/components/StudioLogo";
import {
  GRADIENT_PRESETS,
  THEME_PRESETS,
  contrast,
  themeVars,
} from "@/lib/theme";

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
const ROLE_LABEL: Record<string, string> = {
  leader: "Leader",
  follower: "Follower",
  none: "—",
};

type Studio = {
  id: string;
  name: string;
  slug: string;
  currency: string;
  cancel_hours: number;
  renewal_mode: "auto" | "manual" | "choice";
  enrollment_fee_cents: number;
  contact_email: string | null;
  accent_gradient?: string | null;
  enrollment_valid_days: number;
  accent_color: string;
  logo_url: string | null;
  timezone?: string | null;
};
type Room = { id: string; name: string };
type Series = {
  id: string;
  name: string;
  level: string | null;
  teachers: string | null;
  weekday: number;
  room_id: string | null;
  start_time: string;
  duration_min: number;
  uses_roles: boolean;
  capacity: number | null;
  capacity_leaders: number | null;
  capacity_followers: number | null;
  active: boolean;
  /** Profesores con acceso (migración 0032); undefined si falta */
  teacher_ids?: string[];
};
type TeacherRow = {
  id: string;
  name: string;
  active: boolean;
  email: string | null;
  linked: boolean;
};
type Plan = {
  id: string;
  kind: string;
  name: string;
  price_cents: number;
  classes_per_week: number | null;
  class_count: number | null;
  active: boolean;
  sort: number;
};
type Taken = {
  series_id: string;
  taken_total: number;
  taken_leaders: number;
  taken_followers: number;
};
type Tab =
  | "asistencia"
  | "alumnos"
  | "clases"
  | "precios"
  | "particulares"
  | "salas"
  | "apariencia"
  | "ajustes";

export default function AdminStudio({
  cfg,
  slug,
}: {
  cfg: SupabaseConfig;
  slug: string;
}) {
  const { sb, userId, email, ready } = useSession(cfg);
  const [studio, setStudio] = useState<Studio | null>(null);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [tab, setTab] = useState<Tab>("asistencia");
  const [mods, setMods] = useState<Record<string, boolean>>({});
  const [teacher, setTeacher] = useState(false);
  // «Ver como profe»: ?profe=<id de profesor>
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    setPreview(new URLSearchParams(window.location.search).get("profe"));
  }, []);

  useEffect(() => {
    if (!sb || !userId) return;
    (async () => {
      const { data: s } = await sb
        .from("studios")
        .select(
          "id, name, slug, currency, cancel_hours, renewal_mode, enrollment_fee_cents, enrollment_valid_days, accent_color, logo_url, timezone",
        )
        .eq("slug", slug)
        .maybeSingle();
      if (!s) {
        setAllowed(false);
        return;
      }
      // contact_email llega con la migración 0017; sin ella, el panel sigue funcionando
      const { data: c } = await sb
        .from("studios")
        .select("contact_email")
        .eq("id", s.id)
        .maybeSingle();
      (s as Studio).contact_email =
        (c as { contact_email?: string | null } | null)?.contact_email ?? null;
      // accent_gradient llega con la migración 0027
      const { data: g } = await sb
        .from("studios")
        .select("accent_gradient")
        .eq("id", s.id)
        .maybeSingle();
      (s as Studio).accent_gradient =
        (g as { accent_gradient?: string | null } | null)?.accent_gradient ??
        null;
      // Equipo de la escuela o superadmin de la plataforma
      const { data: ok } = await sb.rpc("is_studio_staff", { sid: s.id });
      if (!ok) {
        // ¿Es profesor de esta escuela? (migración 0032)
        await sb.rpc("claim_teacher");
        const { data: t } = await sb.rpc("is_studio_teacher", {
          p_studio: s.id,
        });
        setTeacher(!!t);
      }
      const { data: m } = await sb
        .from("studio_modules")
        .select("module, enabled")
        .eq("studio_id", s.id);
      setMods(Object.fromEntries((m ?? []).map((x) => [x.module, x.enabled])));
      setStudio(s as Studio);
      setAllowed(!!ok);
    })();
  }, [sb, userId, slug]);

  if (!sb) return <p className="p-10">La base de datos no está conectada.</p>;
  if (!ready) return <p className="p-10 text-muted">Cargando…</p>;
  if (!email) return <LoginForm sb={sb} />;
  if (allowed === null) return <p className="p-10 text-muted">Cargando…</p>;
  if (!allowed && teacher && studio)
    return <TeacherView sb={sb} studio={studio} email={email} />;
  if (allowed && preview && studio)
    return (
      <TeacherView
        sb={sb}
        studio={studio}
        email={email}
        previewTeacher={preview}
      />
    );
  if (!allowed || !studio)
    return (
      <main className="mx-auto max-w-md px-6 py-20">
        <h1 className="font-display text-2xl font-bold">Sin acceso</h1>
        <p className="mt-3 text-muted">
          {email} no forma parte del equipo de este estudio.{" "}
          <Link href="/admin" className="underline">
            Volver
          </Link>
        </p>
      </main>
    );

  // Las secciones de los módulos solo aparecen si están activados en Ajustes
  const tabs = (
    [
      ["asistencia", "Asistencia"],
      ["alumnos", "Alumnos"],
      ["clases", "Clases"],
      ["precios", "Precios"],
      ["particulares", "Clases particulares"],
      ["salas", "Alquiler de salas"],
      ["apariencia", "Apariencia"],
      ["ajustes", "Ajustes"],
    ] as [Tab, string][]
  ).filter(
    ([key]) =>
      (key !== "particulares" || mods.private) &&
      (key !== "salas" || mods.room_rental),
  );

  return (
    <div
      style={themeVars(studio.accent_color, studio.accent_gradient)}
      className="flex flex-1 flex-wrap"
    >
      <nav
        aria-label="Menú del panel"
        className="flex w-full flex-col gap-1 bg-ink p-3 text-white sm:w-auto sm:max-w-full sm:flex-[1_1_220px] sm:p-4"
      >
        <div className="flex items-center gap-2.5 px-2 pb-2 pt-1 sm:pb-5 sm:pt-2">
          <StudioLogo name={studio.name} logoUrl={studio.logo_url} />
          <div className="min-w-0 flex-1 truncate font-bold">{studio.name}</div>
          <button
            type="button"
            className="text-xs text-white/70 underline sm:hidden"
            onClick={() => sb.auth.signOut()}
          >
            Salir
          </button>
        </div>
        {/* En el móvil, las secciones van en una fila que se desliza */}
        <div className="-mx-3 flex gap-1 overflow-x-auto px-3 pb-1 sm:mx-0 sm:flex-col sm:overflow-visible sm:px-0 sm:pb-0">
          {tabs.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              aria-current={tab === key ? "page" : undefined}
              className={`flex h-10 shrink-0 items-center rounded-xl px-3 text-left text-sm sm:h-11 ${
                tab === key
                  ? "bg-white/15 font-bold"
                  : "font-semibold text-white/75 hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="mt-auto hidden flex-col gap-2 px-2 pt-6 text-xs text-white/70 sm:flex">
          <Link href={`/${studio.slug}`} className="underline" target="_blank">
            Ver horario público ↗
          </Link>
          <span>{email}</span>
          <button
            type="button"
            className="w-fit underline"
            onClick={() => sb.auth.signOut()}
          >
            Salir
          </button>
        </div>
      </nav>

      <main className="min-w-0 flex-[999_1_560px] p-4 sm:p-8">
        {tab === "asistencia" && <Attendance sb={sb} studio={studio} />}
        {tab === "alumnos" && <Students sb={sb} studio={studio} />}
        {tab === "clases" && <Classes sb={sb} studio={studio} />}
        {tab === "precios" && <Prices sb={sb} studio={studio} />}
        {tab === "particulares" && <PrivateLessons sb={sb} studio={studio} />}
        {tab === "salas" && <RoomRental sb={sb} studio={studio} />}
        {tab === "apariencia" && (
          <Appearance sb={sb} studio={studio} onSaved={setStudio} />
        )}
        {tab === "ajustes" && (
          <Settings
            sb={sb}
            studio={studio}
            onSaved={setStudio}
            mods={mods}
            setMods={setMods}
          />
        )}
      </main>
    </div>
  );
}

/* ───────────────────────── Alumnos ───────────────────────── */

type MembershipRow = {
  id: string;
  user_id: string | null;
  guest_name: string | null;
  guest_email: string | null;
  guest_phone: string | null;
  payment_method: string;
  starts_on: string;
  auto_renew: boolean;
  ends_on: string | null;
  enrollment_fee_cents: number;
  plans: { name: string; price_cents: number } | null;
  membership_series: {
    role: string;
    class_series: { name: string; weekday: number; start_time: string } | null;
  }[];
};

type TrialRow = {
  id: string;
  user_id: string;
  class_date: string;
  role: string;
  price_cents: number;
  class_series: { name: string; start_time: string } | null;
};

function Students({ sb, studio }: { sb: SupabaseClient; studio: Studio }) {
  const [rows, setRows] = useState<MembershipRow[] | null>(null);
  const [trials, setTrials] = useState<TrialRow[]>([]);
  const [emails, setEmails] = useState<Record<string, string>>({});
  const [bothIds, setBothIds] = useState<Set<string>>(new Set());
  const [changes, setChanges] = useState<
    Record<string, { from: string; n: number }>
  >({});
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  async function cancelMembership(r: MembershipRow, who: string) {
    if (
      !window.confirm(
        `¿Dar de baja a ${who}? Su abono termina hoy y su plaza queda libre.`,
      )
    )
      return;
    const { error } = await sb
      .from("memberships")
      .update({
        status: "cancelled",
        ends_on: new Date().toISOString().slice(0, 10),
        auto_renew: false,
      })
      .eq("id", r.id);
    if (error) setError(error.message);
    setReload((n) => n + 1);
  }

  useEffect(() => {
    (async () => {
      const { data, error } = await sb
        .from("memberships")
        .select(
          "id, user_id, guest_name, guest_email, guest_phone, payment_method, starts_on, auto_renew, ends_on, enrollment_fee_cents, plans(name, price_cents), membership_series(role, class_series(name, weekday, start_time))",
        )
        .eq("studio_id", studio.id)
        .eq("status", "active")
        .order("created_at", { ascending: false });
      if (error) {
        setError(error.message);
        return;
      }
      const list = (data ?? []) as unknown as MembershipRow[];
      setRows(list);
      const { data: bothRows } = await sb
        .from("memberships")
        .select("id")
        .eq("studio_id", studio.id)
        .eq("status", "active")
        .eq("both_roles", true);
      setBothIds(new Set((bothRows ?? []).map((b) => b.id as string)));
      // Cambios de clases programados (migración 0028)
      const { data: chRows } = await sb
        .from("memberships")
        .select("id, next_series, change_from")
        .eq("studio_id", studio.id)
        .eq("status", "active")
        .not("change_from", "is", null);
      setChanges(
        Object.fromEntries(
          (
            (chRows ?? []) as {
              id: string;
              next_series: string[];
              change_from: string;
            }[]
          ).map((c) => [
            c.id,
            { from: c.change_from, n: c.next_series.length },
          ]),
        ),
      );
      const { data: t } = await sb
        .from("trial_bookings")
        .select(
          "id, user_id, class_date, role, price_cents, class_series(name, start_time)",
        )
        .eq("studio_id", studio.id)
        .eq("status", "booked")
        .gte(
          "class_date",
          new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10),
        )
        .order("class_date");
      const trialList = (t ?? []) as unknown as TrialRow[];
      setTrials(trialList);
      const ids = [
        ...new Set(
          [...list, ...trialList]
            .map((r) => r.user_id)
            .filter((x): x is string => !!x),
        ),
      ];
      if (ids.length) {
        const { data: profiles } = await sb
          .from("profiles")
          .select("user_id, email, full_name")
          .in("user_id", ids);
        setEmails(
          Object.fromEntries(
            (profiles ?? []).map((p) => [
              p.user_id,
              p.full_name || p.email || "—",
            ]),
          ),
        );
      }
    })();
  }, [sb, studio.id, reload]);

  const monthly = (rows ?? []).reduce(
    (sum, r) => sum + (r.plans?.price_cents ?? 0),
    0,
  );

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold sm:text-3xl">
          Alumnos con abono
        </h1>
        {!adding && (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="h-11 rounded-xl bg-accent px-4 text-sm font-bold text-on-accent"
          >
            + Añadir alumno
          </button>
        )}
      </div>
      {error && <ErrorBox text={error} />}
      {notice && (
        <p className="rounded-xl bg-ok-soft px-4 py-3 text-sm font-semibold text-ok-text">
          {notice}
        </p>
      )}
      {adding && (
        <AddStudent
          sb={sb}
          studio={studio}
          onDone={(note) => {
            setAdding(false);
            setNotice(note);
            setReload((n) => n + 1);
          }}
          onCancel={() => setAdding(false)}
        />
      )}
      <PendingPayments
        sb={sb}
        studio={studio}
        rows={rows}
        emails={emails}
        reload={reload}
        onChange={() => setReload((n) => n + 1)}
      />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-3">
        <Kpi label="Abonos activos" value={rows ? String(rows.length) : "…"} />
        <Kpi
          label="Ingresos al mes (previsto)"
          value={rows ? formatPrice(monthly, studio.currency) : "…"}
        />
      </div>
      <div className="overflow-x-auto rounded-2xl bg-white p-4">
        {rows && rows.length === 0 ? (
          <p className="p-2 text-muted">
            Todavía nadie tiene abono. Comparte el enlace de tu horario con tus
            alumnos.
          </p>
        ) : (
          <table className="w-full min-w-[760px] border-collapse text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="py-2 pr-3 font-semibold">Alumno</th>
                <th className="px-3 py-2 font-semibold">Clases</th>
                <th className="px-3 py-2 font-semibold">Rol</th>
                <th className="px-3 py-2 font-semibold">Abono</th>
                <th className="px-3 py-2 font-semibold">Pago</th>
                <th className="py-2 pl-3 text-right font-semibold">
                  Precio / mes
                </th>
                <th className="py-2 pl-3"></th>
              </tr>
            </thead>
            <tbody>
              {(rows ?? []).map((r) => {
                const role =
                  r.membership_series.find((m) => m.role !== "none")?.role ??
                  "none";
                return (
                  <tr key={r.id} className="border-t border-line align-top">
                    <td className="py-3 pr-3 font-semibold">
                      {(r.user_id && emails[r.user_id]) ||
                        r.guest_name ||
                        r.guest_email ||
                        "…"}
                      {!r.user_id && (
                        <div className="text-xs font-normal text-muted">
                          {[r.guest_phone, r.guest_email]
                            .filter(Boolean)
                            .join(" · ") || "sin cuenta"}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      {r.membership_series.map((m, i) =>
                        m.class_series ? (
                          <div key={i}>
                            {m.class_series.name} ·{" "}
                            {DAYS.at(m.class_series.weekday - 1)}{" "}
                            {hhmm(m.class_series.start_time)}
                          </div>
                        ) : null,
                      )}
                      {changes[r.id] && (
                        <div className="mt-1 w-fit rounded-md bg-accent-soft px-1.5 py-0.5 text-xs font-semibold text-accent-text">
                          Desde el{" "}
                          {new Date(
                            changes[r.id].from + "T12:00:00",
                          ).toLocaleDateString("es-ES", {
                            day: "numeric",
                            month: "short",
                          })}
                          : {changes[r.id].n}{" "}
                          {changes[r.id].n === 1 ? "clase" : "clases"}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      {bothIds.has(r.id)
                        ? `Ambos · prefiere ${ROLE_LABEL[role]}`
                        : ROLE_LABEL[role]}
                    </td>
                    <td className="px-3 py-3">{r.plans?.name}</td>
                    <td className="px-3 py-3">
                      {r.auto_renew
                        ? "Automático cada mes"
                        : r.ends_on
                          ? `Hasta el ${new Date(r.ends_on).toLocaleDateString("es-ES", { day: "numeric", month: "short" })}`
                          : "Mes a mes"}
                      {PAYMENT_LABEL[r.payment_method] && (
                        <div className="text-xs text-muted">
                          {PAYMENT_LABEL[r.payment_method]}
                        </div>
                      )}
                    </td>
                    <td className="py-3 pl-3 text-right font-bold">
                      {r.plans
                        ? formatPrice(r.plans.price_cents, studio.currency)
                        : "—"}
                      {r.enrollment_fee_cents > 0 && (
                        <div className="text-xs font-semibold text-muted">
                          + matrícula{" "}
                          {formatPrice(r.enrollment_fee_cents, studio.currency)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 pl-3 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          cancelMembership(
                            r,
                            (r.user_id && emails[r.user_id]) ||
                              r.guest_name ||
                              "este alumno",
                          )
                        }
                        className="whitespace-nowrap text-xs text-muted underline hover:text-accent-text"
                      >
                        Dar de baja
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {trials.length > 0 && (
        <div className="rounded-2xl bg-white p-4">
          <h2 className="mb-2 text-base font-bold">Clases de prueba</h2>
          <ul className="flex flex-col">
            {trials.map((t) => (
              <li
                key={t.id}
                className="flex flex-wrap justify-between gap-2 border-t border-line py-2.5 text-sm"
              >
                <span className="font-semibold">
                  {(t.user_id && emails[t.user_id]) || "…"}
                </span>
                <span>
                  {t.class_series?.name} ·{" "}
                  {new Date(t.class_date + "T12:00:00").toLocaleDateString(
                    "es-ES",
                    { weekday: "short", day: "numeric", month: "short" },
                  )}{" "}
                  {t.class_series ? hhmm(t.class_series.start_time) : ""}
                  {t.role !== "none" ? ` · ${ROLE_LABEL[t.role]}` : ""}
                </span>
                <span className="font-bold">
                  {formatPrice(t.price_cents, studio.currency)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/** Renovaciones y abonos de la web que aún no se han pagado. La escuela los marca al cobrar. */
function PendingPayments({
  sb,
  studio,
  rows,
  emails,
  reload,
  onChange,
}: {
  sb: SupabaseClient;
  studio: Studio;
  rows: MembershipRow[] | null;
  emails: Record<string, string>;
  reload: number;
  onChange: () => void;
}) {
  type P = {
    id: string;
    membership_id: string;
    period_start: string;
    period_end: string | null;
    amount_cents: number;
  };
  const [list, setList] = useState<P[]>([]);
  const [method, setMethod] = useState<Record<string, string>>({});

  useEffect(() => {
    sb.from("membership_payments")
      .select("id, membership_id, period_start, period_end, amount_cents")
      .eq("studio_id", studio.id)
      .eq("status", "pending")
      .order("period_start")
      .then(({ data, error }) => setList(error ? [] : ((data ?? []) as P[])));
  }, [sb, studio.id, reload]);

  if (list.length === 0) return null;
  const who = (membershipId: string) => {
    const r = rows?.find((x) => x.id === membershipId);
    if (!r) return "Alumno";
    return (
      (r.user_id && emails[r.user_id]) ||
      r.guest_name ||
      r.guest_email ||
      "Alumno"
    );
  };
  const fmt = (iso: string) =>
    new Date(iso + "T12:00:00").toLocaleDateString("es-ES", {
      day: "numeric",
      month: "short",
    });

  async function mark(p: P, status: "paid" | "cancelled") {
    if (
      status === "cancelled" &&
      !window.confirm("¿Anular este pago pendiente?")
    )
      return;
    await sb
      .from("membership_payments")
      .update({
        status,
        method: method[p.id] ?? "cash",
        paid_at: status === "paid" ? new Date().toISOString() : null,
      })
      .eq("id", p.id);
    onChange();
  }

  return (
    <div className="rounded-2xl border-2 border-ink bg-white p-5">
      <h2 className="text-lg font-bold">Pendientes de pago ({list.length})</h2>
      <p className="text-sm text-muted">
        Renovaciones y abonos hechos en la web. Márcalos cuando cobres.
      </p>
      <ul className="mt-3 flex flex-col">
        {list.map((p) => (
          <li
            key={p.id}
            className="flex flex-wrap items-center gap-3 border-t border-line py-2.5 text-sm"
          >
            <span className="min-w-40 flex-1">
              <b>{who(p.membership_id)}</b>
              <span className="text-muted">
                {" "}
                ·{" "}
                {p.period_end
                  ? `${fmt(p.period_start)} – ${fmt(p.period_end)}`
                  : fmt(p.period_start)}
              </span>
            </span>
            <b>{formatPrice(p.amount_cents, studio.currency)}</b>
            <select
              value={method[p.id] ?? "cash"}
              onChange={(e) => setMethod({ ...method, [p.id]: e.target.value })}
              className="h-9 rounded-lg border border-line bg-white px-2"
              aria-label="Forma de pago"
            >
              <option value="cash">Efectivo</option>
              <option value="transfer">Transferencia</option>
              <option value="other">Otro</option>
            </select>
            <button
              type="button"
              onClick={() => mark(p, "paid")}
              className="h-9 rounded-lg bg-ink px-3 font-bold text-white"
            >
              Pagado ✓
            </button>
            <button
              type="button"
              onClick={() => mark(p, "cancelled")}
              className="text-xs text-muted underline"
            >
              Anular
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const PAYMENT_LABEL: Record<string, string> = {
  cash: "Efectivo",
  transfer: "Transferencia",
  other: "Otro pago",
};

function AddStudent({
  sb,
  studio,
  onDone,
  onCancel,
}: {
  sb: SupabaseClient;
  studio: Studio;
  onDone: (note: string | null) => void;
  onCancel: () => void;
}) {
  const [series, setSeries] = useState<Series[]>([]);
  const [plans, setPlans] = useState<PublicPlan[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [role, setRole] = useState("none");
  const [months, setMonths] = useState(1);
  const [payment, setPayment] = useState("cash");
  const [enrollment, setEnrollment] = useState(studio.enrollment_fee_cents > 0);
  const [welcome, setWelcome] = useState(true);
  const [startNext, setStartNext] = useState(false);
  type Q = {
    first_cents: number;
    monthly_cents: number;
    sessions_left: number | null;
    sessions_total: number | null;
    period_end: string;
    next_start: string;
    start_on: string;
  };
  const [quote, setQuote] = useState<Q | null>(null);
  const pickedKey = picked.join(",");
  useEffect(() => {
    if (!pickedKey) {
      setQuote(null);
      return;
    }
    let live = true;
    sb.rpc("quote_membership", {
      p_studio: studio.id,
      p_series: pickedKey.split(","),
      p_start: null,
    }).then(({ data, error }) => {
      if (live)
        setQuote(error ? null : ((Array.isArray(data) ? data[0] : data) as Q));
    });
    return () => {
      live = false;
    };
  }, [sb, studio.id, pickedKey]);
  const calendar = !!quote && quote.sessions_total !== null;
  const dm = (iso: string) =>
    new Date(iso + "T12:00:00").toLocaleDateString("es-ES", {
      day: "numeric",
      month: "long",
    });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      sb
        .from("class_series")
        .select(
          "id, name, level, teachers, weekday, room_id, start_time, duration_min, uses_roles, capacity, capacity_leaders, capacity_followers, active",
        )
        .eq("studio_id", studio.id)
        .eq("active", true)
        .order("weekday")
        .order("start_time"),
      sb
        .from("plans")
        .select(
          "id, kind, name, price_cents, classes_per_week, class_count, sort",
        )
        .eq("studio_id", studio.id)
        .eq("kind", "monthly_by_classes")
        .eq("active", true),
    ]).then(([s, p]) => {
      setSeries((s.data ?? []) as Series[]);
      setPlans((p.data ?? []) as PublicPlan[]);
    });
  }, [sb, studio.id]);

  const needsRole = series.some((x) => picked.includes(x.id) && x.uses_roles);
  const n = picked.length;
  const tier = tierFor(monthlyTiers(plans), n);
  const plan = tier?.plan;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (n === 0) {
      setError("Elige al menos una clase.");
      return;
    }
    if (needsRole && role === "none") {
      setError("Elige Leader o Follower.");
      return;
    }
    setBusy(true);
    const { data: membershipId, error } = await sb.rpc(
      "admin_create_membership",
      {
        p_studio: studio.id,
        p_series: picked,
        p_role: needsRole ? role.replace("both-", "") : "none",
        p_name: name,
        p_email: email,
        p_phone: phone,
        p_months: months,
        p_payment: payment,
        p_enrollment: enrollment,
        ...(calendar && startNext && quote
          ? { p_start: quote.next_start }
          : {}),
      },
    );
    if (error) {
      setBusy(false);
      setError(error.message);
      return;
    }
    if (role.startsWith("both-") && membershipId)
      await sb
        .from("memberships")
        .update({ both_roles: true })
        .eq("id", membershipId);
    let note: string | null = null;
    if (email.trim() && welcome) {
      const { data: s } = await sb.auth.getSession();
      const r = await fetch("/api/emails/welcome", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${s.session?.access_token ?? ""}`,
        },
        body: JSON.stringify({ membership: membershipId }),
      })
        .then((x) =>
          x.ok || x.status === 404 || x.status === 400 || x.status === 401
            ? (x.json() as Promise<{ sent: boolean; reason?: string }>)
            : { sent: false, reason: `http_${x.status}` },
        )
        .catch(() => ({ sent: false, reason: "network" }));
      note = r.sent
        ? `Le hemos enviado un email a ${email.trim()}.`
        : r.reason === "not_configured"
          ? "Alumno añadido. El email de bienvenida se enviará cuando estén activados los correos."
          : `Alumno añadido, pero no se pudo enviar el email (${r.reason ?? "error"}).`;
    }
    setBusy(false);
    onDone(note);
  }

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-4 rounded-2xl border-2 border-ink bg-white p-5"
    >
      <div>
        <h2 className="text-lg font-bold">Añadir alumno</h2>
        <p className="text-sm text-muted">
          Para quien paga en la escuela. Si pones su email, cuando entre en la
          web verá su abono en «Mi cuenta».
        </p>
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
        <Field label="Nombre">
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={inputCls}
          />
        </Field>
        <Field label="Email (opcional)">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={inputCls}
          />
        </Field>
        <Field label="Teléfono (opcional)">
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className={inputCls}
          />
        </Field>
      </div>

      <div>
        <div className="mb-2 text-xs font-bold text-muted">Clases</div>
        {series.length === 0 ? (
          <p className="text-sm text-muted">
            Primero crea las clases en «Clases».
          </p>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-2">
            {series.map((x) => {
              const on = picked.includes(x.id);
              return (
                <label
                  key={x.id}
                  className={`flex cursor-pointer items-start gap-2 rounded-xl border p-2.5 text-sm ${on ? "border-2 border-ink" : "border-line"}`}
                >
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={(e) =>
                      setPicked(
                        e.target.checked
                          ? [...picked, x.id]
                          : picked.filter((id) => id !== x.id),
                      )
                    }
                    className="mt-0.5 h-4 w-4"
                  />
                  <span>
                    <span className="block font-semibold">{x.name}</span>
                    <span className="block text-xs text-muted">
                      {DAYS.at(x.weekday - 1)} {hhmm(x.start_time)}
                      {x.level ? ` · ${x.level}` : ""}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-end gap-3">
        {needsRole && (
          <Field label="Rol">
            <select
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className={`${inputCls} w-40`}
            >
              <option value="none">Elige…</option>
              <option value="leader">Leader</option>
              <option value="follower">Follower</option>
              <option value="both-leader">Ambos · prefiere Leader</option>
              <option value="both-follower">Ambos · prefiere Follower</option>
            </select>
          </Field>
        )}
        <Field label="Pagado por">
          <select
            value={months}
            onChange={(e) => setMonths(Number(e.target.value))}
            className={`${inputCls} w-36`}
          >
            {[1, 2, 3, 6, 12].map((m) => (
              <option key={m} value={m}>
                {m === 1 ? "1 mes" : `${m} meses`}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Forma de pago">
          <select
            value={payment}
            onChange={(e) => setPayment(e.target.value)}
            className={`${inputCls} w-40`}
          >
            <option value="cash">Efectivo</option>
            <option value="transfer">Transferencia</option>
            <option value="other">Otro</option>
          </select>
        </Field>
        {studio.enrollment_fee_cents > 0 && (
          <label className="flex h-11 items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              checked={enrollment}
              onChange={(e) => setEnrollment(e.target.checked)}
              className="h-5 w-5"
            />
            Pagó la matrícula (
            {formatPrice(studio.enrollment_fee_cents, studio.currency)})
          </label>
        )}
      </div>

      {calendar && quote && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <b>Empieza:</b>
          {[false, true].map((next) => (
            <button
              key={String(next)}
              type="button"
              onClick={() => setStartNext(next)}
              className={`h-10 rounded-xl px-3 font-semibold ${startNext === next ? "bg-ink text-white" : "border border-line"}`}
            >
              {next ? `el ${dm(quote.next_start)}` : "hoy"}
            </button>
          ))}
          {!startNext && quote.first_cents !== quote.monthly_cents && (
            <span className="w-full rounded-xl bg-paper px-3 py-2">
              Este mes paga{" "}
              <b>{formatPrice(quote.first_cents, studio.currency)}</b>: quedan{" "}
              {quote.sessions_left} de {quote.sessions_total} clases hasta el{" "}
              {dm(quote.period_end)}.
              {months > 1
                ? ` Total por ${months} meses: ${formatPrice(quote.first_cents + quote.monthly_cents * (months - 1), studio.currency)}.`
                : ""}
            </span>
          )}
        </div>
      )}
      {n > 0 && plan && (
        <p className="text-sm">
          {isFullPass(tier)
            ? `${plan.name} (todas las clases)`
            : `Abono de ${n} ${n === 1 ? "clase" : "clases"} por semana`}
          : <b>{formatPrice(plan.price_cents, studio.currency)}</b> al mes
          {months > 1
            ? ` · ${formatPrice(plan.price_cents * months, studio.currency)} por ${months} meses`
            : ""}
        </p>
      )}
      {email.trim() && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={welcome}
            onChange={(e) => setWelcome(e.target.checked)}
            className="h-5 w-5"
          />
          Enviarle un email de bienvenida con sus clases y el enlace a «Mi
          cuenta»
        </label>
      )}
      {error && <ErrorBox text={error} />}
      <div className="flex gap-2">
        <button
          type="submit"
          disabled={busy}
          className="h-11 rounded-xl bg-accent px-5 text-sm font-bold text-on-accent disabled:opacity-40"
        >
          {busy ? "Guardando…" : "Añadir alumno"}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="h-11 rounded-xl border border-line px-5 text-sm font-bold"
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}

/* ───────────────────────── Clases ───────────────────────── */

const emptySeries = (): Omit<Series, "id"> => ({
  name: "",
  level: "",
  teachers: "",
  weekday: 1,
  room_id: null,
  start_time: "19:00",
  duration_min: 60,
  uses_roles: false,
  capacity: 12,
  capacity_leaders: 6,
  capacity_followers: 6,
  active: true,
});

function Classes({ sb, studio }: { sb: SupabaseClient; studio: Studio }) {
  const [list, setList] = useState<Series[] | null>(null);
  const [taken, setTaken] = useState<Record<string, Taken>>({});
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rolesEnabled, setRolesEnabled] = useState(false);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [teachers, setTeachers] = useState<TeacherRow[] | null>(null); // null = falta la migración 0032

  const load = useCallback(async () => {
    const [s, t, m, r] = await Promise.all([
      sb
        .from("class_series")
        .select(
          "id, name, level, teachers, weekday, room_id, start_time, duration_min, uses_roles, capacity, capacity_leaders, capacity_followers, active",
        )
        .eq("studio_id", studio.id)
        .order("weekday")
        .order("start_time"),
      sb.rpc("series_availability", { p_studio: studio.id }),
      sb
        .from("studio_modules")
        .select("enabled")
        .eq("studio_id", studio.id)
        .eq("module", "roles")
        .maybeSingle(),
      sb
        .from("rooms")
        .select("id, name")
        .eq("studio_id", studio.id)
        .order("name"),
    ]);
    setRooms((r.data ?? []) as Room[]);
    setRolesEnabled(!!m.data?.enabled);
    if (s.error) setError(s.error.message);
    const seriesList = (s.data ?? []) as Series[];
    // Profesores y quién da cada clase (migración 0032)
    const [ti, tr, ta] = await Promise.all([
      sb
        .from("class_series")
        .select("id, teacher_ids")
        .eq("studio_id", studio.id),
      sb
        .from("teachers")
        .select("id, name, active")
        .eq("studio_id", studio.id)
        .order("sort")
        .order("name"),
      sb
        .from("teacher_access")
        .select("teacher_id, email, user_id")
        .eq("studio_id", studio.id),
    ]);
    if (!ti.error && !ta.error) {
      for (const x of (ti.data ?? []) as {
        id: string;
        teacher_ids: string[];
      }[]) {
        const row = seriesList.find((y) => y.id === x.id);
        if (row) row.teacher_ids = x.teacher_ids ?? [];
      }
      const acc = (ta.data ?? []) as {
        teacher_id: string;
        email: string;
        user_id: string | null;
      }[];
      setTeachers(
        (
          (tr.data ?? []) as { id: string; name: string; active: boolean }[]
        ).map((t) => {
          const a = acc.find((x) => x.teacher_id === t.id);
          return { ...t, email: a?.email ?? null, linked: !!a?.user_id };
        }),
      );
    } else setTeachers(null);
    setList(seriesList);
    setTaken(
      Object.fromEntries(
        ((t.data ?? []) as Taken[]).map((x) => [x.series_id, x]),
      ),
    );
  }, [sb, studio.id]);

  useEffect(() => {
    load();
  }, [load]);

  async function save(values: Omit<Series, "id">, id?: string) {
    setError(null);
    // Dos clases a la vez en la misma sala no pueden coincidir
    if (values.room_id && values.active) {
      const toMin = (t: string) =>
        Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
      const a0 = toMin(values.start_time);
      const a1 = a0 + values.duration_min;
      const clash = (list ?? []).find(
        (c) =>
          c.id !== id &&
          c.active &&
          c.room_id === values.room_id &&
          c.weekday === values.weekday &&
          toMin(c.start_time) < a1 &&
          a0 < toMin(c.start_time) + c.duration_min,
      );
      if (clash) {
        const room =
          rooms.find((x) => x.id === values.room_id)?.name ?? "esa sala";
        setError(
          `En ${room} ya hay «${clash.name}» a las ${hhmm(clash.start_time)} ese día. Elige otra sala u otra hora.`,
        );
        return;
      }
    }
    const picked = (teachers ?? [])
      .filter((t) => values.teacher_ids?.includes(t.id))
      .map((t) => t.name);
    const row = {
      ...values,
      studio_id: studio.id,
      level: values.level || null,
      teachers: values.teachers || (picked.length ? picked.join(" y ") : null),
      capacity: values.uses_roles ? null : values.capacity,
      capacity_leaders: values.uses_roles ? values.capacity_leaders : null,
      capacity_followers: values.uses_roles ? values.capacity_followers : null,
    };
    if (row.teacher_ids === undefined || teachers === null)
      delete row.teacher_ids;
    delete (row as { id?: string }).id;
    const res = id
      ? await sb.from("class_series").update(row).eq("id", id)
      : await sb.from("class_series").insert(row);
    if (res.error) {
      setError(res.error.message);
      return;
    }
    setEditing(null);
    load();
  }

  async function setActive(s: Series, active: boolean) {
    const res = await sb.from("class_series").update({ active }).eq("id", s.id);
    if (res.error) setError(res.error.message);
    load();
  }

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold sm:text-3xl">
          Clases semanales
        </h1>
        <button
          type="button"
          onClick={() => setEditing("new")}
          className="h-11 rounded-xl bg-accent px-4 text-sm font-bold text-on-accent"
        >
          + Añadir clase
        </button>
      </div>
      <RoomsBox sb={sb} studio={studio} rooms={rooms} onChanged={load} />
      {teachers && (
        <TeachersBox
          sb={sb}
          studio={studio}
          teachers={teachers}
          onChanged={load}
        />
      )}
      {error && <ErrorBox text={error} />}
      {editing === "new" && (
        <SeriesForm
          initial={{
            ...emptySeries(),
            room_id: rooms.length === 1 ? rooms[0].id : null,
          }}
          rooms={rooms}
          teachers={teachers}
          rolesEnabled={rolesEnabled}
          onSave={(v) => save(v)}
          onCancel={() => setEditing(null)}
        />
      )}

      <div className="flex flex-col gap-2">
        {(list ?? []).map((s) =>
          editing === s.id ? (
            <SeriesForm
              key={s.id}
              initial={{ ...s, start_time: hhmm(s.start_time) }}
              rolesEnabled={rolesEnabled}
              rooms={rooms}
              teachers={teachers}
              onSave={(v) => save(v, s.id)}
              onCancel={() => setEditing(null)}
            />
          ) : (
            <div
              key={s.id}
              className={`flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl bg-white p-4 ${s.active ? "" : "opacity-55"}`}
            >
              <div className="w-36 shrink-0 text-sm font-bold">
                {DAYS.at(s.weekday - 1)} {hhmm(s.start_time)}
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-bold">
                  {s.name}{" "}
                  {!s.active && (
                    <span className="text-xs font-semibold text-muted">
                      (desactivada)
                    </span>
                  )}
                </div>
                <div className="text-xs text-muted">
                  {[
                    rooms.find((r) => r.id === s.room_id)?.name,
                    s.level,
                    s.teachers,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </div>
              <Occupancy s={s} t={taken[s.id]} />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(s.id)}
                  className="h-10 rounded-lg border border-line px-3 text-sm font-bold"
                >
                  Editar
                </button>
                <button
                  type="button"
                  onClick={() => setActive(s, !s.active)}
                  className="h-10 rounded-lg border border-line px-3 text-sm font-semibold text-muted"
                >
                  {s.active ? "Desactivar" : "Activar"}
                </button>
              </div>
            </div>
          ),
        )}
      </div>
    </section>
  );
}

/** Profesores: nombre y email para su cabinet (solo ven sus clases y pasan lista). */
function TeachersBox({
  sb,
  studio,
  teachers,
  onChanged,
}: {
  sb: SupabaseClient;
  studio: Studio;
  teachers: TeacherRow[];
  onChanged: () => void;
}) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function invite(teacherId: string, address: string) {
    const { data: ses } = await sb.auth.getSession();
    const r = await fetch("/api/emails/teacher", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${ses.session?.access_token ?? ""}`,
      },
      body: JSON.stringify({ teacher: teacherId }),
    })
      .then((x) => x.json() as Promise<{ sent?: number }>)
      .catch(() => ({ sent: 0 }));
    setMsg(
      r.sent
        ? `Invitación enviada a ${address}.`
        : `Acceso guardado. Dile a tu profe que entre con ${address}.`,
    );
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMsg(null);
    setBusy(true);
    const existing = teachers.find(
      (t) => t.name.trim().toLowerCase() === name.trim().toLowerCase(),
    );
    let id = existing?.id;
    if (!id) {
      const { data, error } = await sb
        .from("teachers")
        .insert({
          studio_id: studio.id,
          name: name.trim(),
          offers_private: false,
        })
        .select("id")
        .single();
      if (error) {
        setBusy(false);
        return setError(error.message);
      }
      id = data.id as string;
    }
    if (email.trim()) {
      const { error } = await sb.from("teacher_access").upsert({
        teacher_id: id,
        studio_id: studio.id,
        email: email.trim().toLowerCase(),
        user_id: null,
      });
      if (error) {
        setBusy(false);
        return setError(error.message);
      }
      await invite(id, email.trim());
    }
    setBusy(false);
    setName("");
    setEmail("");
    onChanged();
  }

  async function removeAccess(t: TeacherRow) {
    if (
      !window.confirm(
        `¿Quitar el acceso de ${t.name}? Dejará de ver sus clases.`,
      )
    )
      return;
    const { error } = await sb
      .from("teacher_access")
      .delete()
      .eq("teacher_id", t.id);
    if (error) setError(error.message);
    onChanged();
  }

  return (
    <div className="rounded-2xl bg-white p-4">
      <h2 className="text-base font-bold">Profesores</h2>
      <p className="mt-1 text-sm text-muted">
        Con su email, cada profe entra en su cabinet: ve solo sus clases, quién
        viene y quién recupera, y pasa lista. No ve contactos, pagos ni ajustes.
        En cada clase marca quién la da.
      </p>
      {teachers.length > 0 && (
        <ul className="mt-3 flex flex-col gap-2">
          {teachers.map((t) => (
            <li
              key={t.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-paper px-3 py-2 text-sm"
            >
              <span>
                <b>{t.name}</b>
                <span className="text-muted">
                  {t.email ? ` · ${t.email}` : " · sin acceso"}
                  {t.email && (t.linked ? " · ya ha entrado ✓" : " · invitado")}
                </span>
              </span>
              <a
                href={`?profe=${t.id}`}
                className="text-xs font-bold underline"
              >
                Ver como profe
              </a>
              {t.email && (
                <span className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => invite(t.id, t.email!)}
                    className="text-xs font-semibold underline"
                  >
                    Reenviar invitación
                  </button>
                  <button
                    type="button"
                    onClick={() => removeAccess(t)}
                    className="text-xs text-muted underline"
                  >
                    Quitar acceso
                  </button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} className="mt-3 flex flex-wrap items-end gap-2">
        <Field label="Nombre">
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={`${inputCls} w-44`}
          />
        </Field>
        <Field label="Email para entrar">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={`${inputCls} w-60`}
          />
        </Field>
        <button
          type="submit"
          disabled={busy}
          className="h-11 rounded-xl bg-ink px-4 text-sm font-bold text-white disabled:opacity-40"
        >
          {busy ? "Guardando…" : "+ Añadir profe"}
        </button>
      </form>
      <p className="mt-1 text-xs text-muted">
        Si el profe ya está en la lista, escribe su nombre y su email para darle
        acceso.
      </p>
      {msg && <p className="mt-2 text-sm font-semibold text-ok-text">{msg}</p>}
      {error && <ErrorBox text={error} />}
    </div>
  );
}

function RoomsBox({
  sb,
  studio,
  rooms,
  onChanged,
}: {
  sb: SupabaseClient;
  studio: Studio;
  rooms: Room[];
  onChanged: () => void;
}) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const n = name.trim() || `Sala ${rooms.length + 1}`;
    setError(null);
    const { error } = await sb
      .from("rooms")
      .insert({ studio_id: studio.id, name: n });
    if (error) setError(error.message);
    setName("");
    onChanged();
  }

  async function rename(r: Room, next: string) {
    if (!next.trim() || next === r.name) return;
    const { error } = await sb
      .from("rooms")
      .update({ name: next.trim() })
      .eq("id", r.id);
    if (error) setError(error.message);
    onChanged();
  }

  async function remove(r: Room) {
    if (
      !window.confirm(
        `¿Eliminar «${r.name}»? Sus clases se quedan, pero sin sala.`,
      )
    )
      return;
    const { error } = await sb.from("rooms").delete().eq("id", r.id);
    if (error) setError(error.message);
    onChanged();
  }

  return (
    <div className="rounded-2xl bg-white p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-base font-bold">Salas</h2>
        <span className="text-xs text-muted">
          {rooms.length === 0
            ? "Sin salas: todas las clases van en un solo horario."
            : rooms.length === 1
              ? "1 sala"
              : `${rooms.length} salas: puede haber varias clases a la misma hora.`}
        </span>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {rooms.map((r) => (
          <span
            key={r.id}
            className="flex items-center gap-1 rounded-xl border border-line py-1 pl-1 pr-1"
          >
            <input
              defaultValue={r.name}
              aria-label="Nombre de la sala"
              onBlur={(e) => rename(r, e.target.value)}
              className="h-9 w-32 rounded-lg px-2 text-sm font-semibold outline-none focus:bg-paper"
            />
            <button
              type="button"
              onClick={() => remove(r)}
              aria-label={`Eliminar ${r.name}`}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-muted hover:bg-accent-soft hover:text-accent-text"
            >
              ✕
            </button>
          </span>
        ))}
        <form onSubmit={add} className="flex items-center gap-1">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={`Sala ${rooms.length + 1}`}
            aria-label="Nueva sala"
            className="h-11 w-36 rounded-xl border border-line px-3 text-sm outline-none focus:border-ink"
          />
          <button
            type="submit"
            className="h-11 rounded-xl border border-line px-3 text-sm font-bold"
          >
            + Añadir sala
          </button>
        </form>
      </div>
      {error && (
        <p className="mt-2 text-sm font-semibold text-accent-text">{error}</p>
      )}
    </div>
  );
}

function Occupancy({ s, t }: { s: Series; t?: Taken }) {
  const bar = (taken: number, cap: number, label: string) => (
    <div className="flex items-center gap-2 text-xs font-semibold">
      <span className="w-16 text-muted">{label}</span>
      <span className="h-2 w-20 rounded-full bg-paper">
        <span
          className={`block h-2 rounded-full ${taken >= cap ? "bg-accent" : taken >= cap - 2 ? "bg-few" : "bg-ok"}`}
          style={{ width: `${cap ? Math.min(100, (taken / cap) * 100) : 0}%` }}
        />
      </span>
      {taken}/{cap}
    </div>
  );
  return (
    <div className="flex w-56 flex-col gap-1">
      {s.uses_roles ? (
        <>
          {bar(t?.taken_leaders ?? 0, s.capacity_leaders ?? 0, "Leaders")}
          {bar(t?.taken_followers ?? 0, s.capacity_followers ?? 0, "Followers")}
        </>
      ) : (
        bar(t?.taken_total ?? 0, s.capacity ?? 0, "Plazas")
      )}
    </div>
  );
}

function SeriesForm({
  initial,
  rolesEnabled,
  rooms,
  teachers,
  onSave,
  onCancel,
}: {
  initial: Omit<Series, "id">;
  rolesEnabled: boolean;
  rooms: Room[];
  teachers: TeacherRow[] | null;
  onSave: (v: Omit<Series, "id">) => void;
  onCancel: () => void;
}) {
  const [v, setV] = useState(initial);
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) =>
    setV({ ...v, [k]: val });
  const num = (x: string) => (x === "" ? null : Number(x));

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave(v);
      }}
      className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-3 rounded-2xl border-2 border-ink bg-white p-4"
    >
      <Field label="Nombre de la clase">
        <input
          required
          value={v.name}
          onChange={(e) => set("name", e.target.value)}
          className={inputCls}
        />
      </Field>
      <Field label="Nivel">
        <input
          value={v.level ?? ""}
          onChange={(e) => set("level", e.target.value)}
          className={inputCls}
        />
      </Field>
      <Field label="Profes (texto en el horario)">
        <input
          value={v.teachers ?? ""}
          onChange={(e) => set("teachers", e.target.value)}
          className={inputCls}
        />
      </Field>
      {teachers && teachers.filter((t) => t.active).length > 0 && (
        <div className="col-span-full flex flex-col gap-1.5">
          <span className="text-xs font-bold text-muted">
            Quién da esta clase (la ve en su cabinet de profesor)
          </span>
          <div className="flex flex-wrap gap-2">
            {teachers
              .filter((t) => t.active)
              .map((t) => {
                const on = (v.teacher_ids ?? []).includes(t.id);
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      set(
                        "teacher_ids",
                        on
                          ? (v.teacher_ids ?? []).filter((x) => x !== t.id)
                          : [...(v.teacher_ids ?? []), t.id],
                      )
                    }
                    className={`h-10 rounded-xl px-3 text-sm font-bold ${on ? "bg-ink text-white" : "bg-[#ece7e1] text-[#8f8880]"}`}
                  >
                    {on ? "✓ " : ""}
                    {t.name}
                  </button>
                );
              })}
          </div>
        </div>
      )}
      <Field label="Día">
        <select
          value={v.weekday}
          onChange={(e) => set("weekday", Number(e.target.value))}
          className={inputCls}
        >
          {DAYS.map((d, i) => (
            <option key={d} value={i + 1}>
              {d}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Hora">
        <input
          type="time"
          required
          value={hhmm(v.start_time)}
          onChange={(e) => set("start_time", e.target.value)}
          className={inputCls}
        />
      </Field>
      {rooms.length > 0 && (
        <Field label="Sala">
          <select
            value={v.room_id ?? ""}
            onChange={(e) => set("room_id", e.target.value || null)}
            className={inputCls}
          >
            <option value="">Sin sala</option>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Duración (min)">
        <input
          type="number"
          min={15}
          step={5}
          value={v.duration_min}
          onChange={(e) => set("duration_min", Number(e.target.value))}
          className={inputCls}
        />
      </Field>
      {(rolesEnabled || v.uses_roles) && (
        <label className="flex items-center gap-2 self-end pb-3 text-sm font-semibold">
          <input
            type="checkbox"
            checked={v.uses_roles}
            onChange={(e) => set("uses_roles", e.target.checked)}
            className="h-5 w-5"
          />
          Plazas separadas Leader / Follower
        </label>
      )}
      {v.uses_roles ? (
        <>
          <Field label="Plazas leaders">
            <input
              type="number"
              min={1}
              required
              value={v.capacity_leaders ?? ""}
              onChange={(e) => set("capacity_leaders", num(e.target.value))}
              className={inputCls}
            />
          </Field>
          <Field label="Plazas followers">
            <input
              type="number"
              min={1}
              required
              value={v.capacity_followers ?? ""}
              onChange={(e) => set("capacity_followers", num(e.target.value))}
              className={inputCls}
            />
          </Field>
        </>
      ) : (
        <Field label="Plazas">
          <input
            type="number"
            min={1}
            required
            value={v.capacity ?? ""}
            onChange={(e) => set("capacity", num(e.target.value))}
            className={inputCls}
          />
        </Field>
      )}
      <div className="col-span-full flex gap-2">
        <button
          type="submit"
          className="h-11 rounded-xl bg-accent px-5 text-sm font-bold text-on-accent"
        >
          Guardar
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="h-11 rounded-xl border border-line px-5 text-sm font-bold"
        >
          Cancelar
        </button>
      </div>
    </form>
  );
}

/* ───────────────────────── Precios ───────────────────────── */

const KIND_LABEL: Record<string, string> = {
  trial: "Clase de prueba",
  drop_in: "Clase suelta",
  monthly_by_classes: "Abono mensual por nº de clases",
  pack: "Bono de clases",
  subscription: "Suscripción",
};

function Prices({ sb, studio }: { sb: SupabaseClient; studio: Studio }) {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await sb
      .from("plans")
      .select(
        "id, kind, name, price_cents, classes_per_week, class_count, active, sort",
      )
      .eq("studio_id", studio.id)
      .order("sort");
    if (error) setError(error.message);
    setPlans((data ?? []) as Plan[]);
  }, [sb, studio.id]);

  useEffect(() => {
    load();
  }, [load]);

  async function update(p: Plan, patch: Partial<Plan>) {
    setError(null);
    const { error } = await sb.from("plans").update(patch).eq("id", p.id);
    if (error) setError(error.message);
    else {
      setSaved(p.id);
      setTimeout(() => setSaved(null), 1500);
    }
    load();
  }

  async function remove(p: Plan) {
    if (!window.confirm(`¿Eliminar «${p.name}»? No se puede deshacer.`)) return;
    setError(null);
    const { error } = await sb.from("plans").delete().eq("id", p.id);
    if (error) {
      setError(
        error.code === "23503"
          ? `«${p.name}» ya lo usa algún alumno, así que no se puede eliminar. Desactívalo para que no aparezca en la web.`
          : error.message,
      );
    }
    load();
  }

  async function add(kind: string) {
    const sort = Math.max(0, ...(plans ?? []).map((p) => p.sort)) + 1;
    const { error } = await sb.from("plans").insert({
      studio_id: studio.id,
      kind,
      name: KIND_LABEL[kind],
      price_cents: 0,
      classes_per_week: kind === "monthly_by_classes" ? 1 : null,
      class_count:
        kind === "trial" || kind === "drop_in" ? 1 : kind === "pack" ? 8 : null,
      sort,
    });
    if (error) setError(error.message);
    load();
  }

  return (
    <section className="flex flex-col gap-5">
      <h1 className="font-display text-2xl font-bold sm:text-3xl">
        Precios y formas de pago
      </h1>
      <p className="max-w-2xl text-sm text-muted">
        Lo que está desactivado no aparece en tu web.
      </p>
      {error && <ErrorBox text={error} />}

      <h2 className="mt-2 text-lg font-bold">Clase de prueba</h2>
      <p className="-mt-3 max-w-2xl text-sm text-muted">
        Una sola clase, una vez, solo para alumnos nuevos. Si está activa, en tu
        horario aparece «Clase de prueba».
      </p>
      <div className="flex flex-col gap-2">
        {(plans ?? [])
          .filter((p) => p.kind === "trial")
          .map((p) => (
            <PlanRow
              key={p.id}
              plan={p}
              currency={studio.currency}
              saved={saved === p.id}
              onSave={(patch) => update(p, patch)}
              onDelete={() => remove(p)}
            />
          ))}
        {plans && !plans.some((p) => p.kind === "trial") && (
          <button
            type="button"
            onClick={() => add("trial")}
            className="h-11 w-fit rounded-xl border border-line bg-white px-4 text-sm font-semibold"
          >
            + Ofrecer clase de prueba
          </button>
        )}
      </div>

      <h2 className="mt-2 text-lg font-bold">Abono mensual</h2>
      <p className="-mt-3 max-w-2xl text-sm text-muted">
        El precio según cuántas clases por semana elige el alumno.
      </p>
      <div className="flex flex-col gap-2">
        {(plans ?? [])
          .filter(
            (p) =>
              p.kind !== "trial" &&
              !(p.kind === "monthly_by_classes" && p.classes_per_week === null),
          )
          .map((p) => (
            <PlanRow
              key={p.id}
              plan={p}
              currency={studio.currency}
              saved={saved === p.id}
              onSave={(patch) => update(p, patch)}
              onDelete={() => remove(p)}
            />
          ))}
        <button
          type="button"
          onClick={() => add("monthly_by_classes")}
          className="h-11 w-fit rounded-xl border border-line bg-white px-4 text-sm font-semibold"
        >
          + Añadir opción de abono
        </button>
      </div>

      <h2 className="mt-2 text-lg font-bold">∞ Full pass</h2>
      {plans && (
        <FullPassBox
          key={plans.map((p) => p.id + p.price_cents + p.active).join()}
          sb={sb}
          studio={studio}
        />
      )}
      <p className="text-xs text-muted">
        La suscripción (cobro automático cada mes) se configura en Ajustes →
        Renovación del abono.
      </p>
    </section>
  );
}

function PlanRow({
  plan,
  currency,
  saved,
  onSave,
  onDelete,
}: {
  plan: Plan;
  currency: string;
  saved: boolean;
  onSave: (patch: Partial<Plan>) => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(plan.name);
  const [price, setPrice] = useState(String(plan.price_cents / 100));
  const [cpw, setCpw] = useState(
    plan.classes_per_week === null ? "" : String(plan.classes_per_week),
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave({
          name,
          price_cents: Math.round(Number(price.replace(",", ".")) * 100),
          ...(plan.kind === "monthly_by_classes"
            ? { classes_per_week: cpw === "" ? null : Number(cpw) }
            : {}),
        });
      }}
      className={`flex flex-wrap items-end gap-3 rounded-2xl bg-white p-4 ${plan.active ? "" : "opacity-55"}`}
    >
      <div className="flex w-full items-center justify-between text-xs font-bold text-muted">
        {KIND_LABEL[plan.kind]}
        <button
          type="button"
          onClick={onDelete}
          aria-label={`Eliminar ${plan.name}`}
          title="Eliminar"
          className="-my-2 flex h-9 w-9 items-center justify-center rounded-lg text-base text-muted hover:bg-accent-soft hover:text-accent-text"
        >
          ✕
        </button>
      </div>
      <Field label="Nombre">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={`${inputCls} w-56`}
        />
      </Field>
      {plan.kind === "monthly_by_classes" && (
        <Field label="Clases por semana">
          <input
            type="number"
            min={1}
            required
            value={cpw}
            onChange={(e) => setCpw(e.target.value)}
            className={`${inputCls} w-32`}
          />
        </Field>
      )}
      <Field label={`Precio (${currency})`}>
        <input
          inputMode="decimal"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          className={`${inputCls} w-28`}
        />
      </Field>
      <button
        type="submit"
        className="h-11 rounded-xl bg-ink px-4 text-sm font-bold text-white"
      >
        {saved ? "Guardado ✓" : "Guardar"}
      </button>
      <button
        type="button"
        onClick={() => onSave({ active: !plan.active })}
        className="h-11 rounded-xl border border-line px-4 text-sm font-semibold"
      >
        {plan.active ? "Desactivar" : "Activar"}
      </button>
      <span className="pb-3 text-sm text-muted">
        {formatPrice(plan.price_cents, currency)}
      </span>
    </form>
  );
}

/** Full pass = abono mensual sin número de clases (classes_per_week vacío).
 *  class_count = desde cuántas clases se aplica; vacío = cuando sale igual o más barato que contar clases. */
function FullPassBox({ sb, studio }: { sb: SupabaseClient; studio: Studio }) {
  const [plan, setPlan] = useState<Plan | null | undefined>(undefined);
  const [name, setName] = useState("Full pass");
  const [price, setPrice] = useState("");
  const [from, setFrom] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data } = await sb
      .from("plans")
      .select(
        "id, kind, name, price_cents, classes_per_week, class_count, active, sort",
      )
      .eq("studio_id", studio.id)
      .eq("kind", "monthly_by_classes")
      .is("classes_per_week", null)
      .order("sort")
      .limit(1);
    const p = (data?.[0] as Plan | undefined) ?? null;
    setPlan(p);
    if (p) {
      setName(p.name);
      setPrice(p.price_cents ? String(p.price_cents / 100) : "");
      setFrom(p.class_count ? String(p.class_count) : "");
    }
  }, [sb, studio.id]);

  useEffect(() => {
    load();
  }, [load]);

  const on = !!plan?.active;

  async function setOn(value: boolean) {
    setError(null);
    if (plan) {
      const { error } = await sb
        .from("plans")
        .update({ active: value })
        .eq("id", plan.id);
      if (error) setError(error.message);
    } else if (value) {
      const { error } = await sb.from("plans").insert({
        studio_id: studio.id,
        kind: "monthly_by_classes",
        name: "Full pass",
        price_cents: 0,
        classes_per_week: null,
        class_count: null,
        sort: 99,
      });
      if (error) setError(error.message);
    }
    load();
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!plan) return;
    setError(null);
    const { error } = await sb
      .from("plans")
      .update({
        name: name.trim() || "Full pass",
        price_cents: Math.round(Number(price.replace(",", ".") || 0) * 100),
        class_count: from === "" ? null : Number(from),
      })
      .eq("id", plan.id);
    if (error) setError(error.message);
    else {
      setMsg("Guardado ✓");
      setTimeout(() => setMsg(null), 1500);
    }
    load();
  }

  if (plan === undefined) return null;

  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-white p-5">
      <p className="text-sm text-muted">
        Un precio fijo al mes y el alumno va a todas las clases que quiera. Al
        elegir clases en tu web, el precio pasa solo al Full pass cuando llega
        al número de clases que indiques o cuando sale más barato que pagar por
        clases.
      </p>
      <div
        className="flex gap-2"
        role="radiogroup"
        aria-label="¿Ofreces Full pass?"
      >
        {[true, false].map((v) => (
          <button
            key={String(v)}
            type="button"
            role="radio"
            aria-checked={on === v}
            onClick={() => on !== v && setOn(v)}
            className={`h-11 rounded-xl px-5 text-sm font-bold ${on === v ? "bg-ink text-white" : "border border-line"}`}
          >
            {v ? "Sí, tenemos Full pass" : "No"}
          </button>
        ))}
      </div>
      {on && (
        <form onSubmit={save} className="flex flex-wrap items-end gap-3">
          <Field label="Nombre">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={`${inputCls} w-44`}
            />
          </Field>
          <Field label="Clases por semana">
            <span
              className="flex h-11 w-24 items-center justify-center rounded-xl border border-line bg-paper text-2xl"
              title="Todas las que quiera"
            >
              ∞
            </span>
          </Field>
          <Field label={`Precio al mes (${studio.currency})`}>
            <input
              required
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              className={`${inputCls} w-28`}
            />
          </Field>
          <Field label="Se aplica desde (clases)">
            <input
              type="number"
              min={1}
              value={from}
              placeholder="automático"
              onChange={(e) => setFrom(e.target.value)}
              className={`${inputCls} w-36`}
            />
          </Field>
          <button
            type="submit"
            className="h-11 rounded-xl bg-ink px-4 text-sm font-bold text-white"
          >
            {msg ?? "Guardar"}
          </button>
        </form>
      )}
      {on && plan && plan.price_cents === 0 && (
        <p className="text-sm font-semibold text-accent-text">
          Pon el precio del Full pass.
        </p>
      )}
      {error && <ErrorBox text={error} />}
    </div>
  );
}

/** Reglas de las recuperaciones (como la normativa de Freedom: 23 h, 7 días). */
function RecoveryRulesBox({
  sb,
  studio,
}: {
  sb: SupabaseClient;
  studio: Studio;
}) {
  const [hours, setHours] = useState("");
  const [days, setDays] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    sb.from("studios")
      .select("recover_notice_hours, recover_window_days")
      .eq("id", studio.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) setError("Falta ejecutar la migración 0026 en Supabase.");
        else if (data) {
          setHours(String(data.recover_notice_hours));
          setDays(String(data.recover_window_days));
        }
      });
  }, [sb, studio.id]);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        const { error } = await sb
          .from("studios")
          .update({
            recover_notice_hours: Number(hours),
            recover_window_days: Number(days),
          })
          .eq("id", studio.id);
        if (error) setError(error.message);
        else {
          setMsg("Guardado ✓");
          setTimeout(() => setMsg(null), 1500);
        }
      }}
      className="flex flex-col gap-3 rounded-2xl bg-white p-5"
    >
      <div>
        <h2 className="text-base font-bold">Recuperaciones</h2>
        <p className="mt-1 text-sm text-muted">
          El alumno pulsa «No voy» en su cuenta. Si avisa a tiempo, puede
          recuperar la clase otro día: la misma clase, en su nivel o uno
          inferior, si hay plaza. Si avisa tarde, la clase cuenta como hecha.
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Avisar al menos (horas antes)">
          <input
            type="number"
            min={0}
            max={168}
            required
            value={hours}
            onChange={(e) => setHours(e.target.value)}
            className={`${inputCls} w-40`}
          />
        </Field>
        <Field label="Recuperar en los siguientes (días)">
          <input
            type="number"
            min={1}
            max={60}
            required
            value={days}
            onChange={(e) => setDays(e.target.value)}
            className={`${inputCls} w-40`}
          />
        </Field>
        <button
          type="submit"
          className="h-11 rounded-xl bg-ink px-4 text-sm font-bold text-white"
        >
          {msg ?? "Guardar"}
        </button>
      </div>
      {error && <ErrorBox text={error} />}
    </form>
  );
}

/** Qué pasa cuando un alumno cambia de clases a mitad de mes (migración 0028). */
function ChangeModeBox({ sb, studio }: { sb: SupabaseClient; studio: Studio }) {
  const [mode, setMode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    sb.from("studios")
      .select("change_mode")
      .eq("id", studio.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) setError("Falta ejecutar la migración 0028 en Supabase.");
        else
          setMode(
            (data as { change_mode: string } | null)?.change_mode ?? "next",
          );
      });
  }, [sb, studio.id]);
  async function save(value: string) {
    setMode(value);
    setError(null);
    const { error } = await sb
      .from("studios")
      .update({ change_mode: value })
      .eq("id", studio.id);
    if (error) setError(error.message);
  }
  return (
    <fieldset className="flex flex-col gap-3 rounded-2xl bg-white p-5">
      <legend className="sr-only">Cambios de clases a mitad de mes</legend>
      <div>
        <h2 className="text-base font-bold">
          Cambios de clases a mitad de mes
        </h2>
        <p className="mt-1 text-sm text-muted">
          Si el alumno quita una clase, la sigue teniendo hasta final de mes (lo
          pagado, pagado) y paga menos desde el mes siguiente. Para cuando añade
          una clase, elige:
        </p>
      </div>
      {mode !== null &&
        (
          [
            [
              "next",
              "Desde el mes siguiente",
              "Su plaza en la clase nueva queda reservada; empieza a ir el día 1 y paga el nuevo precio desde entonces.",
            ],
            [
              "now_extra",
              "Empieza ya y paga la diferencia",
              "Va desde esta semana y paga la parte que falta por las clases que quedan este mes. Aparece en «Pendientes de pago».",
            ],
          ] as const
        ).map(([value, title, hint]) => (
          <label
            key={value}
            className="flex cursor-pointer items-start gap-3 rounded-xl border border-line p-3"
          >
            <input
              type="radio"
              name="change-mode"
              checked={mode === value}
              onChange={() => save(value)}
              className="mt-1"
            />
            <span>
              <span className="block text-sm font-bold">{title}</span>
              <span className="block text-xs text-muted">{hint}</span>
            </span>
          </label>
        ))}
      {error && <ErrorBox text={error} />}
    </fieldset>
  );
}

/** Modo prueba: los alumnos ven un aviso con el email de la escuela. */
function TestModeBox({ sb, studio }: { sb: SupabaseClient; studio: Studio }) {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    sb.from("studios")
      .select("test_mode")
      .eq("id", studio.id)
      .maybeSingle()
      .then(({ data, error }) => setOn(error ? null : !!data?.test_mode));
  }, [sb, studio.id]);
  if (on === null) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white p-5">
      <div className="max-w-xl">
        <h2 className="text-base font-bold">Modo prueba</h2>
        <p className="mt-1 text-sm text-muted">
          Tus alumnos verán arriba: «Estamos probando el sistema. Si algo no
          funciona, escríbenos» con el email de la escuela. Útil las primeras
          semanas.
        </p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        onClick={async () => {
          const { error } = await sb
            .from("studios")
            .update({ test_mode: !on })
            .eq("id", studio.id);
          if (!error) setOn(!on);
        }}
        className={`h-11 rounded-xl px-5 text-sm font-bold ${on ? "bg-few text-white" : "border border-line"}`}
      >
        {on ? "Activado" : "Desactivado"}
      </button>
    </div>
  );
}

/** Mes natural o 30 días, y qué paga quien empieza a mitad de mes. */
function AbonoPeriodBox({
  sb,
  studio,
}: {
  sb: SupabaseClient;
  studio: Studio;
}) {
  type Cfg = {
    abono_period: "calendar" | "rolling";
    prorate_mode: "proportional" | "per_class";
    single_class_cents: number;
    next_month_from_day: number | null;
  };
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [single, setSingle] = useState("");
  const [fromDay, setFromDay] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    sb.from("studios")
      .select(
        "abono_period, prorate_mode, single_class_cents, next_month_from_day",
      )
      .eq("id", studio.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) {
          setError("Falta ejecutar la migración 0021 en Supabase.");
          return;
        }
        const c = data as Cfg;
        setCfg(c);
        setSingle(
          c.single_class_cents ? String(c.single_class_cents / 100) : "",
        );
        setFromDay(c.next_month_from_day ? String(c.next_month_from_day) : "");
      });
  }, [sb, studio.id]);

  async function save(patch: Partial<Cfg>) {
    setError(null);
    const { error } = await sb
      .from("studios")
      .update(patch)
      .eq("id", studio.id);
    if (error) setError(error.message);
    else {
      setCfg((c) => (c ? { ...c, ...patch } : c));
      setMsg("Guardado ✓");
      setTimeout(() => setMsg(null), 1500);
    }
  }

  const choice = (
    on: boolean,
    label: string,
    hint: string,
    onClick: () => void,
  ) => (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      onClick={onClick}
      className={`flex flex-col items-start rounded-xl p-3 text-left text-sm ${on ? "border-2 border-ink bg-white" : "border border-line"}`}
    >
      <b>{label}</b>
      <span className="text-xs text-muted">{hint}</span>
    </button>
  );

  return (
    <div className="flex flex-col gap-4 rounded-2xl bg-white p-5">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-base font-bold">Periodo del abono</h2>
        {msg && (
          <span className="text-sm font-semibold text-ok-text">{msg}</span>
        )}
      </div>
      {cfg && (
        <>
          <div
            className="grid gap-2 sm:grid-cols-2"
            role="radiogroup"
            aria-label="Periodo del abono"
          >
            {choice(
              cfg.abono_period === "calendar",
              "Mes natural (del 1 al último día)",
              "Todos pagan a primeros de mes. Lo más habitual.",
              () => save({ abono_period: "calendar" }),
            )}
            {choice(
              cfg.abono_period === "rolling",
              "Un mes desde que paga",
              "Cada alumno tiene su propia fecha (p. ej. del 20 al 20).",
              () => save({ abono_period: "rolling" }),
            )}
          </div>

          {cfg.abono_period === "calendar" && (
            <>
              <div className="flex flex-col gap-2">
                <b className="text-sm">
                  Si alguien empieza a mitad de mes, paga…
                </b>
                <div
                  className="grid gap-2 sm:grid-cols-2"
                  role="radiogroup"
                  aria-label="Precio a mitad de mes"
                >
                  {choice(
                    cfg.prorate_mode === "proportional",
                    "La parte proporcional",
                    "Precio del abono × clases que quedan ÷ clases del mes. Festivos y clases canceladas no cuentan.",
                    () => save({ prorate_mode: "proportional" }),
                  )}
                  {choice(
                    cfg.prorate_mode === "per_class",
                    "Cada clase que queda, a precio de clase suelta",
                    "Como mucho, el precio del mes entero.",
                    () => save({ prorate_mode: "per_class" }),
                  )}
                </div>
                {cfg.prorate_mode === "per_class" && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      save({
                        single_class_cents: Math.round(
                          Number(single.replace(",", ".") || 0) * 100,
                        ),
                      });
                    }}
                    className="flex flex-wrap items-end gap-3"
                  >
                    <Field label={`Precio de una clase (${studio.currency})`}>
                      <input
                        required
                        inputMode="decimal"
                        value={single}
                        onChange={(e) => setSingle(e.target.value)}
                        className={`${inputCls} w-32`}
                      />
                    </Field>
                    <button
                      type="submit"
                      className="h-11 rounded-xl bg-ink px-4 text-sm font-bold text-white"
                    >
                      Guardar
                    </button>
                  </form>
                )}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  save({
                    next_month_from_day:
                      fromDay === ""
                        ? null
                        : Math.min(31, Math.max(1, Number(fromDay))),
                  });
                }}
                className="flex flex-col gap-2"
              >
                <b className="text-sm">Ofrecer «empezar el mes que viene»</b>
                <p className="text-xs text-muted">
                  Desde ese día del mes, el alumno elige: empezar ya (pagando
                  solo lo que queda) o empezar el día 1 del mes siguiente. Vacío
                  = no se ofrece.
                </p>
                <div className="flex flex-wrap items-end gap-3">
                  <Field label="A partir del día">
                    <input
                      type="number"
                      min={1}
                      max={31}
                      value={fromDay}
                      placeholder="p. ej. 20"
                      onChange={(e) => setFromDay(e.target.value)}
                      className={`${inputCls} w-32`}
                    />
                  </Field>
                  <button
                    type="submit"
                    className="h-11 rounded-xl bg-ink px-4 text-sm font-bold text-white"
                  >
                    Guardar
                  </button>
                </div>
              </form>
            </>
          )}
        </>
      )}
      {error && <ErrorBox text={error} />}
    </div>
  );
}

/** Festivos y cierres: días en que no hay ninguna clase. */
function HolidaysBox({ sb, studio }: { sb: SupabaseClient; studio: Studio }) {
  type Closure = {
    id: string;
    date_from: string;
    date_to: string;
    reason: string | null;
  };
  const today = new Date().toISOString().slice(0, 10);
  const [list, setList] = useState<Closure[] | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await sb
      .from("class_cancellations")
      .select("id, date_from, date_to, reason")
      .eq("studio_id", studio.id)
      .is("series_id", null)
      .gte("date_to", today)
      .order("date_from");
    if (error) setError(error.message);
    setList((data ?? []) as Closure[]);
  }, [sb, studio.id, today]);

  useEffect(() => {
    load();
  }, [load]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const end = to || from;
    if (!from) return;
    if (end < from) {
      setError("La fecha final no puede ser antes que la inicial.");
      return;
    }
    const { error } = await sb.from("class_cancellations").insert({
      studio_id: studio.id,
      series_id: null,
      date_from: from,
      date_to: end,
      reason: reason.trim() || null,
    });
    if (error) setError(error.message);
    else {
      setFrom("");
      setTo("");
      setReason("");
    }
    load();
  }

  async function remove(c: Closure) {
    if (!window.confirm("¿Quitar este cierre? Ese día volverá a haber clases."))
      return;
    const { error } = await sb
      .from("class_cancellations")
      .delete()
      .eq("id", c.id);
    if (error) setError(error.message);
    load();
  }

  const fmt = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("es-ES", {
      weekday: "short",
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    });
  };

  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-white p-5">
      <div>
        <h2 className="text-base font-bold">Días sin clase</h2>
        <p className="mt-1 text-sm text-muted">
          Festivos, vacaciones, cierres. Esos días no hay ninguna clase: lo ven
          los alumnos en el horario y en «Mi cuenta». Para cancelar solo una
          clase, ve a Asistencia, abre ese día y pulsa «Cancelar esta clase».
        </p>
      </div>
      {list && list.length > 0 && (
        <ul className="flex flex-col">
          {list.map((c) => (
            <li
              key={c.id}
              className="flex flex-wrap items-center justify-between gap-2 border-t border-line py-2 text-sm"
            >
              <span>
                <b>{c.reason || "Cerrado"}</b>
                <span className="text-muted">
                  {" "}
                  ·{" "}
                  {c.date_from === c.date_to
                    ? fmt(c.date_from)
                    : `${fmt(c.date_from)} – ${fmt(c.date_to)}`}
                </span>
              </span>
              <button
                type="button"
                onClick={() => remove(c)}
                aria-label="Quitar"
                className="text-muted hover:text-accent-text"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} className="flex flex-wrap items-end gap-3">
        <Field label="Desde">
          <input
            type="date"
            required
            min={today}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className={`${inputCls} w-44`}
          />
        </Field>
        <Field label="Hasta (si son varios días)">
          <input
            type="date"
            min={from || today}
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className={`${inputCls} w-44`}
          />
        </Field>
        <Field label="Motivo">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Navidad, festivo…"
            className={`${inputCls} w-48`}
          />
        </Field>
        <button
          type="submit"
          className="h-11 rounded-xl bg-ink px-4 text-sm font-bold text-white"
        >
          Añadir
        </button>
      </form>
      {error && <ErrorBox text={error} />}
    </div>
  );
}

/* ───────────────────────── Ajustes ───────────────────────── */

const RENEWAL: [Studio["renewal_mode"], string, string][] = [
  [
    "choice",
    "El alumno elige",
    "Al pagar, cada alumno decide: cada mes automáticamente o solo este mes.",
  ],
  [
    "auto",
    "Solo suscripción automática",
    "Se cobra cada mes con las mismas clases hasta que el alumno cancele.",
  ],
  [
    "manual",
    "Solo pago mes a mes",
    "El abono vale un mes; el alumno vuelve a elegir y pagar cada mes.",
  ],
];

const COMING_SOON = ["online", "payments"];

const MODULES: [string, string, string][] = [
  [
    "private",
    "Clases particulares",
    "Reservas de clases privadas con tus profesores. Aparece la sección «Clases particulares» en el panel y en tu web.",
  ],
  [
    "room_rental",
    "Alquiler de salas",
    "Alquilas tus salas por horas para ensayos o clases. Aparece «Alquiler de salas» en el panel y en tu web.",
  ],
  [
    "recoveries",
    "Recuperaciones",
    "Quien avisa a tiempo de que no viene puede recuperar la clase otro día.",
  ],
  [
    "roles_both",
    "Rol «Ambos»",
    "El alumno puede elegir Leader, Follower o Ambos (con su rol preferido).",
  ],
  [
    "roles",
    "Plazas separadas Leader / Follower",
    "Para clases en pareja: el grupo se mantiene equilibrado.",
  ],
  [
    "waitlist",
    "Lista de espera",
    "Cuando una clase está completa, los alumnos pueden apuntarse en espera.",
  ],
  [
    "payments",
    "Pagos online",
    "Los alumnos pagan al reservar (se activará con Stripe).",
  ],
  [
    "online",
    "Clases online",
    "Clases por videollamada: el enlace llega después de reservar.",
  ],
];

function Settings({
  sb,
  studio,
  onSaved,
  mods,
  setMods,
}: {
  sb: SupabaseClient;
  studio: Studio;
  onSaved: (s: Studio) => void;
  mods: Record<string, boolean>;
  setMods: (m: Record<string, boolean>) => void;
}) {
  const [name, setName] = useState(studio.name);
  const [contact, setContact] = useState(studio.contact_email ?? "");
  const [hours, setHours] = useState(String(studio.cancel_hours));
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggle(module: string) {
    const enabled = !mods[module];
    setMods({ ...mods, [module]: enabled });
    const { error } = await sb
      .from("studio_modules")
      .upsert({ studio_id: studio.id, module, enabled });
    if (error) setError(error.message);
  }

  const [fee, setFee] = useState(
    String((studio.enrollment_fee_cents ?? 0) / 100),
  );
  const [feeDays, setFeeDays] = useState(
    String(studio.enrollment_valid_days ?? 365),
  );
  const [feeMsg, setFeeMsg] = useState<string | null>(null);
  async function saveFee(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const patch = {
      enrollment_fee_cents: Math.round(
        Number(fee.replace(",", ".") || 0) * 100,
      ),
      enrollment_valid_days: Number(feeDays) || 365,
    };
    const { error } = await sb
      .from("studios")
      .update(patch)
      .eq("id", studio.id);
    if (error) setError(error.message);
    else {
      onSaved({ ...studio, ...patch });
      setFeeMsg("Guardado ✓");
      setTimeout(() => setFeeMsg(null), 1500);
    }
  }

  const [renewal, setRenewal] = useState(studio.renewal_mode ?? "choice");
  async function saveRenewal(value: Studio["renewal_mode"]) {
    setRenewal(value);
    setError(null);
    const { error } = await sb
      .from("studios")
      .update({ renewal_mode: value })
      .eq("id", studio.id);
    if (error) setError(error.message);
    else onSaved({ ...studio, renewal_mode: value });
  }

  async function saveStudio(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const patch = {
      name,
      cancel_hours: Number(hours),
      ...((contact.trim() || null) !== studio.contact_email
        ? { contact_email: contact.trim() || null }
        : {}),
    };
    const { error } = await sb
      .from("studios")
      .update(patch)
      .eq("id", studio.id);
    if (error) setError(error.message);
    else {
      onSaved({ ...studio, ...patch });
      setMsg("Guardado ✓");
      setTimeout(() => setMsg(null), 1500);
    }
  }

  return (
    <section className="flex max-w-3xl flex-col gap-5">
      <h1 className="font-display text-2xl font-bold sm:text-3xl">Ajustes</h1>
      {error && <ErrorBox text={error} />}

      <PasswordBox
        sb={sb}
        title="Tu contraseña"
        text="Para entrar al panel con email y contraseña, sin esperar el enlace. Tu navegador puede guardarla."
      />

      <form
        onSubmit={saveStudio}
        className="flex flex-wrap items-end gap-3 rounded-2xl bg-white p-5"
      >
        <Field label="Nombre del estudio">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={`${inputCls} w-64`}
          />
        </Field>
        <Field label="Email de la escuela (aquí llegan las respuestas)">
          <input
            type="email"
            value={contact}
            onChange={(e) => setContact(e.target.value)}
            placeholder="hola@tuescuela.com"
            className={`${inputCls} w-72`}
          />
        </Field>
        <Field label="Cancelación gratis hasta (horas antes)">
          <input
            type="number"
            min={0}
            value={hours}
            onChange={(e) => setHours(e.target.value)}
            className={`${inputCls} w-28`}
          />
        </Field>
        <button
          type="submit"
          className="h-11 rounded-xl bg-ink px-4 text-sm font-bold text-white"
        >
          {msg ?? "Guardar"}
        </button>
      </form>

      <form
        onSubmit={saveFee}
        className="flex flex-col gap-3 rounded-2xl bg-white p-5"
      >
        <div>
          <h2 className="text-base font-bold">Matrícula</h2>
          <p className="mt-1 text-sm text-muted">
            Pago único con el primer abono. Sigue válida mientras el alumno
            tenga abono; si pasa más tiempo del indicado sin abono, al volver la
            paga de nuevo. Pon 0 si no cobras matrícula.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <Field label={`Importe (${studio.currency})`}>
            <input
              inputMode="decimal"
              value={fee}
              onChange={(e) => setFee(e.target.value)}
              className={`${inputCls} w-28`}
            />
          </Field>
          <Field label="Caduca tras (días sin abono)">
            <input
              type="number"
              min={1}
              value={feeDays}
              onChange={(e) => setFeeDays(e.target.value)}
              className={`${inputCls} w-28`}
            />
          </Field>
          <button
            type="submit"
            className="h-11 rounded-xl bg-ink px-4 text-sm font-bold text-white"
          >
            {feeMsg ?? "Guardar"}
          </button>
        </div>
      </form>

      <TestModeBox sb={sb} studio={studio} />

      <AbonoPeriodBox sb={sb} studio={studio} />
      <ChangeModeBox sb={sb} studio={studio} />

      <HolidaysBox sb={sb} studio={studio} />

      <div className="flex flex-col gap-2">
        <h2 className="text-base font-bold">∞ Full pass</h2>
        <FullPassBox sb={sb} studio={studio} />
      </div>

      <fieldset className="rounded-2xl bg-white p-5">
        <legend className="sr-only">Renovación del abono</legend>
        <h2 className="text-base font-bold">Renovación del abono</h2>
        <p className="mt-1 text-sm text-muted">
          Cómo pagan tus alumnos el abono mensual.
        </p>
        <div className="mt-3 flex flex-col gap-2">
          {RENEWAL.map(([value, title, help]) => (
            <label
              key={value}
              className={`flex cursor-pointer gap-3 rounded-xl border p-3 ${
                renewal === value
                  ? "border-2 border-accent bg-accent-soft"
                  : "border-line"
              }`}
            >
              <input
                type="radio"
                name="renewal_mode"
                checked={renewal === value}
                onChange={() => saveRenewal(value)}
                className="mt-1 h-4 w-4 accent-accent"
              />
              <span>
                <span className="block text-sm font-bold">{title}</span>
                <span className="block text-xs text-muted">{help}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {mods.recoveries && <RecoveryRulesBox sb={sb} studio={studio} />}

      <div className="rounded-2xl bg-white p-5">
        <h2 className="text-base font-bold">Módulos del estudio</h2>
        <p className="mt-1 text-sm text-muted">
          Activa solo lo que necesitas; lo demás no aparece en tu web.
        </p>
        <div className="mt-3 flex flex-col">
          {MODULES.map(([key, label, help]) => (
            <div
              key={key}
              className="flex items-center justify-between gap-4 border-t border-line py-3"
            >
              <div>
                <div className="flex items-center gap-2 text-sm font-bold">
                  {label}
                  {COMING_SOON.includes(key) && (
                    <span className="rounded-md bg-paper px-1.5 py-0.5 text-[11px] font-semibold text-muted">
                      Próximamente
                    </span>
                  )}
                </div>
                <div className="text-xs text-muted">{help}</div>
              </div>
              {COMING_SOON.includes(key) ? (
                <span className="text-xs text-muted">—</span>
              ) : (
                <button
                  type="button"
                  role="switch"
                  aria-checked={!!mods[key]}
                  aria-label={label}
                  onClick={() => toggle(key)}
                  className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${mods[key] ? "bg-accent" : "bg-full"}`}
                >
                  <span
                    className={`absolute top-1 h-5 w-5 rounded-full bg-white transition-all ${mods[key] ? "left-6" : "left-1"}`}
                  />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ───────────────────────── Apariencia ───────────────────────── */

function Appearance({
  sb,
  studio,
  onSaved,
}: {
  sb: SupabaseClient;
  studio: Studio;
  onSaved: (s: Studio) => void;
}) {
  const [accent, setAccent] = useState(studio.accent_color || "#b8235a");
  const [gradient, setGradient] = useState<string | null>(
    studio.accent_gradient ?? null,
  );
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dirty =
    accent.toLowerCase() !== (studio.accent_color || "").toLowerCase() ||
    gradient !== (studio.accent_gradient ?? null);
  const lowContrast = contrast(accent, "#ffffff") < 3;

  function flash(text: string) {
    setMsg(text);
    setTimeout(() => setMsg(null), 2000);
  }

  async function saveColor() {
    setError(null);
    const { error } = await sb
      .from("studios")
      .update({ accent_color: accent })
      .eq("id", studio.id);
    if (error) {
      setError(error.message);
      return;
    }
    if (gradient !== (studio.accent_gradient ?? null)) {
      const g = await sb
        .from("studios")
        .update({ accent_gradient: gradient })
        .eq("id", studio.id);
      if (g.error) {
        setError(
          g.error.message.includes("accent_gradient")
            ? "Para los degradados falta ejecutar la migración 0027 en Supabase."
            : g.error.message,
        );
        return;
      }
    }
    {
      onSaved({ ...studio, accent_color: accent, accent_gradient: gradient });
      flash("Color guardado ✓");
    }
  }

  async function uploadLogo(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setError("Sube el logo en PNG, JPG o WebP.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setError("El logo no puede pesar más de 2 MB.");
      return;
    }
    setBusy(true);
    const ext =
      file.type === "image/png"
        ? "png"
        : file.type === "image/webp"
          ? "webp"
          : "jpg";
    const path = `${studio.id}/logo-${Date.now()}.${ext}`;
    const up = await sb.storage
      .from("logos")
      .upload(path, file, { contentType: file.type, upsert: false });
    if (up.error) {
      setBusy(false);
      setError(up.error.message);
      return;
    }
    const url = sb.storage.from("logos").getPublicUrl(path).data.publicUrl;
    const { error } = await sb
      .from("studios")
      .update({ logo_url: url })
      .eq("id", studio.id);
    setBusy(false);
    if (error) {
      setError(error.message);
      return;
    }
    removeStored(studio.logo_url);
    onSaved({ ...studio, logo_url: url });
    flash("Logo guardado ✓");
  }

  function removeStored(url: string | null) {
    const marker = "/object/public/logos/";
    if (url && url.includes(marker))
      sb.storage.from("logos").remove([url.split(marker)[1]]);
  }

  async function removeLogo() {
    setError(null);
    const { error } = await sb
      .from("studios")
      .update({ logo_url: null })
      .eq("id", studio.id);
    if (error) {
      setError(error.message);
      return;
    }
    removeStored(studio.logo_url);
    onSaved({ ...studio, logo_url: null });
  }

  return (
    <section className="flex max-w-4xl flex-col gap-5">
      <h1 className="font-display text-2xl font-bold sm:text-3xl">
        Apariencia
      </h1>
      <p className="-mt-2 max-w-2xl text-sm text-muted">
        Elige el color y el logo para que el horario combine con tu web. Los
        cambios se ven al momento en tu horario público.
      </p>
      {error && <ErrorBox text={error} />}

      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 flex-[1_1_340px] flex-col gap-5">
          <div className="rounded-2xl bg-white p-5">
            <h2 className="text-base font-bold">Color principal</h2>
            <div
              className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(88px,1fr))] gap-2"
              role="group"
              aria-label="Colores listos"
            >
              {THEME_PRESETS.map((p) => {
                const on =
                  !gradient && p.accent.toLowerCase() === accent.toLowerCase();
                return (
                  <button
                    key={p.key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setAccent(p.accent);
                      setGradient(null);
                    }}
                    className={`flex flex-col items-center gap-1.5 rounded-xl border p-2 text-xs font-semibold ${
                      on ? "border-2 border-ink" : "border-line"
                    }`}
                  >
                    <span
                      className="h-8 w-full rounded-lg"
                      style={{ background: p.accent }}
                    />
                    {p.name}
                  </button>
                );
              })}
            </div>

            <h3 className="mt-4 text-sm font-bold">Degradados</h3>
            <div
              className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(88px,1fr))] gap-2"
              role="group"
              aria-label="Degradados"
            >
              {GRADIENT_PRESETS.map((g) => {
                const on = gradient === g.key;
                return (
                  <button
                    key={g.key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      setGradient(g.key);
                      setAccent(g.base);
                    }}
                    className={`flex flex-col items-center gap-1.5 rounded-xl border p-2 text-xs font-semibold ${
                      on ? "border-2 border-ink" : "border-line"
                    }`}
                  >
                    <span
                      className="h-8 w-full rounded-lg"
                      style={{ background: g.css }}
                    />
                    {g.name}
                  </button>
                );
              })}
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-sm font-bold">
                <input
                  type="color"
                  value={accent}
                  onChange={(e) => {
                    setAccent(e.target.value);
                    setGradient(null);
                  }}
                  className="h-11 w-14 cursor-pointer rounded-lg border border-line bg-white p-1"
                />
                Otro color
              </label>
              <span className="font-mono text-sm text-muted">
                {accent.toUpperCase()}
              </span>
            </div>
            {lowContrast && (
              <p className="mt-3 rounded-xl bg-paper px-3 py-2 text-xs leading-relaxed">
                Es un color claro: en los botones usaremos texto oscuro para que
                se lea bien.
              </p>
            )}

            <div className="mt-4 flex items-center gap-3">
              <button
                type="button"
                onClick={saveColor}
                disabled={!dirty}
                className="h-11 rounded-xl bg-ink px-5 text-sm font-bold text-white disabled:opacity-40"
              >
                Guardar color
              </button>
              {dirty && (
                <button
                  type="button"
                  onClick={() => {
                    setAccent(studio.accent_color);
                    setGradient(studio.accent_gradient ?? null);
                  }}
                  className="text-sm underline"
                >
                  Deshacer
                </button>
              )}
              {msg && (
                <span className="text-sm font-semibold text-ok-text">
                  {msg}
                </span>
              )}
            </div>
          </div>

          <div className="rounded-2xl bg-white p-5">
            <h2 className="text-base font-bold">Logo</h2>
            <p className="mt-1 text-sm text-muted">
              PNG, JPG o WebP, hasta 2 MB. Mejor con fondo transparente.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-4">
              <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-ink">
                <StudioLogo
                  name={studio.name}
                  logoUrl={studio.logo_url}
                  size={40}
                />
              </div>
              <label className="inline-flex h-11 cursor-pointer items-center rounded-xl border border-line px-4 text-sm font-bold">
                {busy
                  ? "Subiendo…"
                  : studio.logo_url
                    ? "Cambiar logo"
                    : "Subir logo"}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={uploadLogo}
                  disabled={busy}
                  className="sr-only"
                />
              </label>
              {studio.logo_url && (
                <button
                  type="button"
                  onClick={removeLogo}
                  className="text-sm text-muted underline"
                >
                  Quitar logo
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="min-w-0 flex-[1_1_300px]">
          <div className="mb-2 text-xs font-bold text-muted">Vista previa</div>
          <div
            style={themeVars(accent, gradient)}
            className="overflow-hidden rounded-2xl border border-line bg-cream"
          >
            <div className="flex items-center gap-2.5 bg-ink px-4 py-3 text-white">
              <StudioLogo
                name={studio.name}
                logoUrl={studio.logo_url}
                size={30}
              />
              <span className="text-sm font-bold">{studio.name}</span>
            </div>
            <div className="flex flex-col gap-3 p-4">
              <div className="inline-flex w-fit gap-1 rounded-xl bg-white p-1 text-xs font-bold">
                <span className="rounded-lg bg-accent px-3 py-2 text-on-accent">
                  Abono mensual
                </span>
                <span className="px-3 py-2">Clase de prueba</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl border-2 border-ink bg-ink p-2.5 text-white">
                  <div className="text-[11px] font-bold opacity-80">
                    ✓ Elegida
                  </div>
                  <div className="text-sm font-bold">Salsa Spicy</div>
                </div>
                <div className="rounded-xl border border-line bg-white p-2.5">
                  <div className="text-sm font-bold">Bachata</div>
                  <div className="text-[11px] font-bold text-ok-text">
                    6 plazas libres
                  </div>
                </div>
              </div>
              <div className="flex justify-between rounded-lg bg-accent-soft px-2 py-1.5 text-xs font-bold text-accent-text">
                <span>2 clases por semana</span>
                <span>60 €</span>
              </div>
              <div className="flex h-11 items-center justify-center rounded-xl bg-accent text-sm font-bold text-on-accent">
                Confirmar abono
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ───────────────────────── Piezas comunes ───────────────────────── */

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

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-white p-4">
      <div className="text-sm text-muted">{label}</div>
      <div className="mt-1 font-display text-2xl font-bold">{value}</div>
    </div>
  );
}

function ErrorBox({ text }: { text: string }) {
  return (
    <p className="rounded-xl bg-accent-soft px-3 py-2 text-sm font-semibold text-accent-text">
      {text}
    </p>
  );
}
