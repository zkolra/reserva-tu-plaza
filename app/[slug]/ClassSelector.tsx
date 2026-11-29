"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  formatPrice,
  freeSpots,
  isFullPass,
  monthlyTiers,
  otherRoleSpots,
  tierFor,
} from "@/lib/pricing";
import type { ClassSeries, DanceRole, StudioData } from "@/lib/types";
import {
  useAccount,
  type ChangeQuote,
  type Quote,
  type SupabaseConfig,
} from "@/lib/useAccount";

const DAY_NAMES = [
  "Lunes",
  "Martes",
  "Miércoles",
  "Jueves",
  "Viernes",
  "Sábado",
  "Domingo",
];
const hhmm = (t: string) => t.slice(0, 5);

/** Próxima fecha (AAAA-MM-DD) de una clase semanal; 1 = lunes. */
function nextDate(weekday: number, time: string) {
  const now = new Date();
  const d = new Date(now);
  d.setDate(now.getDate() + ((weekday - (now.getDay() || 7) + 7) % 7));
  const [h, m] = time.split(":").map(Number);
  d.setHours(h, m, 0, 0);
  if (d <= now) d.setDate(d.getDate() + 7);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function formatDay(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("es-ES", {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

function spotsText(n: number) {
  if (n <= 0) return "Completo";
  return n === 1 ? "Queda 1 plaza" : `${n} plazas libres`;
}

export default function ClassSelector({
  data,
  supabaseConfig,
}: {
  data: StudioData;
  supabaseConfig: SupabaseConfig;
}) {
  const { studio, series, plans, availability, modules } = data;
  const rolesOn = modules.roles !== false && series.some((s) => s.uses_roles);
  const rooms = data.rooms ?? [];
  const showRooms = rooms.length > 1;
  const roomName = (x: ClassSeries) =>
    rooms.find((r) => r.id === x.room_id)?.name ?? "";
  const [role, setRole] = useState<DanceRole>("follower");
  // «Ambos»: baila los dos roles; la plaza cuenta en el preferido (role)
  const [both, setBoth] = useState(false);
  const allowBoth = !!data.modules.roles_both;
  const [selected, setSelected] = useState<string[]>([]);
  // "abono" = abono mensual; "trial" = una sola clase de prueba
  const [purpose, setPurpose] = useState<"abono" | "trial">("abono");
  const [trialDate, setTrialDate] = useState<string | null>(null);
  const router = useRouter();
  const account = useAccount(data.isDemo ? null : supabaseConfig, studio.id);
  // Mes natural: cuánto se paga este mes si se empieza hoy, y la opción de empezar el día 1
  const [startNext, setStartNext] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  const quoteFn = account.quote;
  const selectedKey = selected.join(",");
  useEffect(() => {
    if (purpose !== "abono" || !selectedKey) {
      setQuote(null);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      quoteFn(selectedKey.split(","), null).then((q) => live && setQuote(q));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [quoteFn, selectedKey, purpose]);
  const startsNext = !!quote?.offer_next && startNext;
  // Cambio de clases con abono en curso: desde cuándo vale y si hay que pagar diferencia
  const [change, setChange] = useState<ChangeQuote | null>(null);
  const [savedChange, setSavedChange] = useState<ChangeQuote | null>(null);
  const quoteChangeFn = account.quoteChange;
  const hasMine = !!account.mine;
  useEffect(() => {
    let live = true;
    if (!hasMine || !selectedKey) {
      setChange(null);
      return;
    }
    quoteChangeFn(selectedKey.split(",")).then((q) => live && setChange(q));
    return () => {
      live = false;
    };
  }, [quoteChangeFn, selectedKey, hasMine]);
  const partial =
    !!quote &&
    quote.sessions_total !== null &&
    quote.first_cents !== quote.monthly_cents;
  const payNow = quote
    ? startsNext
      ? quote.next_cents
      : quote.first_cents
    : null;
  const dayMonth = (iso: string) =>
    new Date(iso + "T12:00:00").toLocaleDateString("es-ES", {
      day: "numeric",
      month: "long",
    });
  const mineIds = account.mine?.current ?? [];
  const storeKey = `rtp:${studio.slug}:pending`;

  // Selección pendiente (p. ej. al volver del enlace del email): se recupera una vez
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storeKey);
      if (raw) {
        const saved = JSON.parse(raw) as {
          selected: string[];
          role: DanceRole;
          purpose?: "abono" | "trial";
        };
        setSelected(
          saved.selected.filter((id) => series.some((s) => s.id === id)),
        );
        setRole(saved.role);
        if (saved.purpose) setPurpose(saved.purpose);
      }
    } catch {}
    setRestored(true);
  }, [storeKey, series]);

  // Si no había nada pendiente, se muestra el abono que ya tiene
  const mine = account.mine;
  useEffect(() => {
    if (!restored || !mine) return;
    let pending = false;
    try {
      pending = !!localStorage.getItem(storeKey);
    } catch {}
    if (!pending) {
      setPurpose("abono");
      setSelected(mine.series);
      setRole(mine.role);
      setBoth(mine.both);
      setAutoRenew(mine.autoRenew);
    }
  }, [restored, mine, storeKey]);

  function remember(next: string[], nextRole: DanceRole) {
    try {
      localStorage.setItem(
        storeKey,
        JSON.stringify({ selected: next, role: nextRole, purpose }),
      );
    } catch {}
  }

  // Renovación: el estudio decide; si deja elegir, por defecto automática
  const mode = studio.renewal_mode ?? "choice";
  const [autoRenew, setAutoRenew] = useState(mode !== "manual");
  const effectiveAuto =
    mode === "auto" ? true : mode === "manual" ? false : autoRenew;
  // Sin sesión no sabemos si ya es alumno: se muestra la matrícula y se descuenta al entrar
  const feeDue =
    studio.enrollment_fee_cents > 0 &&
    (account.mine ? false : (account.enrollmentDue ?? true));

  const [step, setStep] = useState<"choose" | "email" | "sent" | "done">(
    "choose",
  );
  const [emailInput, setEmailInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onContinue() {
    setError(null);
    if (!account.enabled) {
      setError(
        "Esto es una demo: conecta la base de datos para guardar reservas.",
      );
      return;
    }
    if (!account.email) {
      remember(selected, role);
      setStep("email");
      return;
    }
    setBusy(true);
    if (purpose === "trial") {
      const res = await account.bookTrial(selected[0], role);
      setBusy(false);
      if (res.error) {
        setError(res.error);
        return;
      }
      try {
        localStorage.removeItem(storeKey);
      } catch {}
      setTrialDate(res.date ?? null);
      setStep("done");
      router.refresh();
      return;
    }
    const pendingChange = change?.is_change && classesChanged ? change : null;
    const err = await account.save(
      selected,
      role,
      effectiveAuto,
      startsNext && quote ? quote.next_start : null,
    );
    if (!err && allowBoth) await account.setBoth(both);
    setBusy(false);
    if (err) {
      setError(err);
      return;
    }
    try {
      localStorage.removeItem(storeKey);
    } catch {}
    setSavedChange(pendingChange);
    setStep("done");
    router.refresh();
  }

  async function onSendLink(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const err = await account.sendLink(emailInput.trim());
    setBusy(false);
    if (err) setError(err);
    else setStep("sent");
  }

  const isMine = (id: string) =>
    mineIds.includes(id) &&
    (account.mine?.role === role || !byIdSafe(id)?.uses_roles);
  const byIdSafe = (id: string) => series.find((s) => s.id === id);
  const changed =
    !account.mine ||
    account.mine.role !== role ||
    account.mine.autoRenew !== effectiveAuto ||
    account.mine.series.length !== selected.length ||
    selected.some((id) => !account.mine?.series.includes(id));
  const classesChanged =
    !!account.mine &&
    (account.mine.series.length !== selected.length ||
      selected.some((id) => !account.mine?.series.includes(id)));

  const days = useMemo(
    () => [...new Set(series.map((s) => s.weekday))].sort((a, b) => a - b),
    [series],
  );
  const times = useMemo(
    () => [...new Set(series.map((s) => hhmm(s.start_time)))].sort(),
    [series],
  );
  const tiers = useMemo(() => monthlyTiers(plans), [plans]);
  // Móvil: un día cada vez (pestañas), empezando por hoy si hay clases
  const [mobileDay, setMobileDay] = useState<number | null>(null);
  const todayDow = ((new Date().getDay() + 6) % 7) + 1;
  const shownDay = mobileDay ?? (days.includes(todayDow) ? todayDow : days[0]);
  const trial = plans.find((p) => p.kind === "trial");

  const byId = (id: string) => series.find((s) => s.id === id) as ClassSeries;
  const roleWord = role === "leader" ? "leader" : "follower";

  function toggle(s: ClassSeries) {
    setStep("choose");
    setError(null);
    if (selected.includes(s.id)) {
      setSelected(selected.filter((x) => x !== s.id));
      return;
    }
    if (freeSpots(s, availability[s.id], role) <= 0 && !isMine(s.id)) return;
    // Clase de prueba: solo una; elegir otra la sustituye
    setSelected(purpose === "trial" ? [s.id] : [...selected, s.id]);
  }

  function switchPurpose(next: "abono" | "trial") {
    if (next === purpose) return;
    setPurpose(next);
    setSelected(next === "abono" && account.mine ? account.mine.series : []);
    setStep("choose");
    setError(null);
  }
  const canTrial = !!trial && !account.mine && account.trialAvailable !== false;

  const n = selected.length;
  const tier = tierFor(tiers, n);
  const nextTier = tier ? tierFor(tiers, n + 1) : null;
  const hint = isFullPass(tier)
    ? "Tienes el Full pass: añade todas las clases que quieras, el precio no cambia"
    : tier && nextTier && nextTier.plan.id !== tier.plan.id
      ? isFullPass(nextTier)
        ? `Con una clase más tienes el Full pass (todas las clases) por ${formatPrice(nextTier.plan.price_cents, studio.currency)} al mes`
        : nextTier.plan.price_cents === tier.plan.price_cents
          ? "Puedes añadir otra clase sin pagar más"
          : `Añade otra clase por solo ${formatPrice(nextTier.plan.price_cents - tier.plan.price_cents, studio.currency)} más al mes`
      : null;

  // Una tarjeta de clase (en una misma hora puede haber varias, p. ej. en salas distintas)
  const renderCard = (s: ClassSeries) => {
    const a = availability[s.id];
    const free = freeSpots(s, a, role);
    const isSel = selected.includes(s.id);
    const meta = [s.level, s.teachers, showRooms ? roomName(s) : null]
      .filter(Boolean)
      .join(" · ");

    if (isSel) {
      return (
        <button
          key={s.id}
          type="button"
          aria-pressed="true"
          onClick={() => toggle(s)}
          className="flex sm:min-h-[118px] flex-col gap-1 rounded-2xl border-2 border-ink bg-ink p-3 text-left text-white"
        >
          <span className="text-xs font-bold text-accent-soft">✓ Elegida</span>
          <span className="text-sm font-bold">{s.name}</span>
          <span className="text-xs text-white/75">{meta}</span>
          <span className="text-xs text-white/75">Toca para quitar</span>
        </button>
      );
    }

    if (free <= 0 && !isMine(s.id)) {
      return (
        <button
          key={s.id}
          type="button"
          disabled
          className="flex sm:min-h-[118px] flex-col gap-1 rounded-2xl border border-line bg-paper p-3 text-left text-muted"
        >
          <span className="text-sm font-bold">{s.name}</span>
          <span className="text-xs">{meta}</span>
          <span className="mt-0.5 flex items-center gap-1.5 text-xs font-bold">
            <Dot color="bg-full" />
            {s.uses_roles && rolesOn ? `Completo para ${roleWord}` : "Completo"}
          </span>
          {modules.waitlist !== false && (
            <span className="text-[11px] underline">Lista de espera</span>
          )}
        </button>
      );
    }

    const other = otherRoleSpots(s, a, role);
    return (
      <button
        key={s.id}
        type="button"
        aria-pressed="false"
        onClick={() => toggle(s)}
        className="flex sm:min-h-[118px] flex-col gap-1 rounded-2xl border border-line bg-white p-3 text-left hover:border-ink"
      >
        <span className="text-sm font-bold">{s.name}</span>
        <span className="text-xs text-muted">{meta}</span>
        <span
          className={`mt-0.5 flex items-center gap-1.5 text-xs font-bold ${free <= 2 ? "text-few-text" : "text-ok-text"}`}
        >
          <Dot color={free <= 2 ? "bg-few" : "bg-ok"} />
          {isMine(s.id) ? "Tu plaza está reservada" : spotsText(free)}
          {!isMine(s.id) && s.uses_roles && rolesOn ? ` (${roleWord})` : ""}
        </span>
        {s.uses_roles && rolesOn && (
          <span className="text-[11px] text-muted">
            {role === "follower" ? "Leaders" : "Followers"}:{" "}
            {other > 0 ? `${other} libres` : "completo"}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="mx-auto max-w-7xl px-4 pb-28 pt-8 sm:px-6 sm:pb-8">
      <h1 className="font-display text-3xl font-bold sm:text-4xl">
        {purpose === "trial" ? "Elige tu clase de prueba" : "Elige tus clases"}
      </h1>
      <p className="mt-2 max-w-2xl text-base leading-relaxed text-muted">
        {purpose === "trial"
          ? "Elige una clase para conocer la escuela. Es solo una vez y solo para alumnos nuevos."
          : "Marca las clases a las que quieres venir cada semana. El precio de tu abono se calcula solo."}
      </p>

      {(data.cancellations ?? []).length > 0 && (
        <ul
          className="mt-4 flex max-w-2xl flex-col gap-1.5"
          aria-label="Avisos"
        >
          {(data.cancellations ?? []).slice(0, 5).map((c, i) => {
            const fmt = (iso: string) => {
              const [y, m, d] = iso.split("-").map(Number);
              return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(
                "es-ES",
                {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                  timeZone: "UTC",
                },
              );
            };
            const cls = c.series_id
              ? data.series.find((x) => x.id === c.series_id)
              : null;
            if (c.series_id && !cls) return null;
            return (
              <li
                key={i}
                className="rounded-xl border border-line bg-white px-3 py-2 text-sm"
              >
                <b>
                  {cls
                    ? `${cls.name} ${cls.start_time.slice(0, 5)}: cancelada`
                    : `Sin clases${c.reason ? ` · ${c.reason}` : ""}`}
                </b>
                <span className="text-muted">
                  {" "}
                  ·{" "}
                  {c.date_from === c.date_to
                    ? fmt(c.date_from)
                    : `del ${fmt(c.date_from)} al ${fmt(c.date_to)}`}
                  {cls && c.reason ? ` · ${c.reason}` : ""}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {canTrial && trial && (
        <div
          className="mt-5 inline-flex flex-wrap gap-1 rounded-2xl bg-white p-1"
          role="group"
          aria-label="Qué quieres reservar"
        >
          {(
            [
              ["abono", "Abono mensual"],
              [
                "trial",
                `Clase de prueba · ${formatPrice(trial.price_cents, studio.currency)}`,
              ],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={purpose === value}
              onClick={() => switchPurpose(value)}
              className={`h-11 rounded-xl px-4 text-sm font-bold ${purpose === value ? "bg-accent text-on-accent" : "text-ink"}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-4">
        {rolesOn && (
          <div
            className="flex items-center gap-2"
            role="group"
            aria-label="Rol de baile"
          >
            <span className="text-sm font-bold">Bailo como:</span>
            {(
              [
                "follower",
                "leader",
                ...(allowBoth ? (["both"] as const) : []),
              ] as const
            ).map((r) => {
              const on = r === "both" ? both : !both && role === r;
              return (
                <button
                  key={r}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    if (r === "both") setBoth(true);
                    else {
                      setBoth(false);
                      setRole(r);
                    }
                  }}
                  className={`h-11 rounded-xl px-4 text-sm font-bold ${
                    on
                      ? "bg-ink text-white"
                      : "border border-line bg-white text-ink"
                  }`}
                >
                  {r === "follower"
                    ? "Follower"
                    : r === "leader"
                      ? "Leader"
                      : "Ambos"}
                </button>
              );
            })}
          </div>
        )}
        {rolesOn && both && (
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label="Rol preferido"
          >
            <span className="text-sm text-muted">Prefiero:</span>
            {(["leader", "follower"] as const).map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={role === r}
                onClick={() => setRole(r)}
                className={`h-9 rounded-lg px-3 text-sm font-bold ${
                  role === r
                    ? "bg-accent text-on-accent"
                    : "border border-line bg-white"
                }`}
              >
                {r === "leader" ? "Leader" : "Follower"}
              </button>
            ))}
            <span className="w-full text-xs text-muted">
              Tu plaza cuenta como {role === "leader" ? "leader" : "follower"};
              si falta pareja, el profe puede pedirte el otro rol.
            </span>
          </div>
        )}
        <div className="flex flex-wrap gap-4 text-sm text-muted">
          <Legend color="bg-ok" label="Hay plazas" />
          <Legend color="bg-few" label="Quedan pocas" />
          <Legend color="bg-full" label="Completo" />
        </div>
      </div>

      <div className="mt-6 flex flex-wrap items-start gap-6">
        {/* ── Móvil: pestañas de días + lista ── */}
        <section aria-label="Horario" className="w-full min-w-0 sm:hidden">
          <div
            className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-2"
            role="tablist"
            aria-label="Día"
          >
            {days.map((d) => {
              const count = series.filter(
                (x) => x.weekday === d && selected.includes(x.id),
              ).length;
              const on = d === shownDay;
              return (
                <button
                  key={d}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setMobileDay(d)}
                  className={`relative flex h-12 shrink-0 flex-col items-center justify-center rounded-xl px-4 text-sm font-bold ${
                    on
                      ? "bg-ink text-white"
                      : "border border-line bg-white text-ink"
                  }`}
                >
                  {(DAY_NAMES.at(d - 1) ?? "").slice(0, 3)}
                  {count > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-[11px] text-on-accent">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex flex-col gap-4">
            {times
              .filter((t) =>
                series.some(
                  (x) => x.weekday === shownDay && hhmm(x.start_time) === t,
                ),
              )
              .map((t) => (
                <div key={t} className="flex flex-col gap-2">
                  <div className="text-sm font-bold text-muted">{t}</div>
                  {series
                    .filter(
                      (x) => x.weekday === shownDay && hhmm(x.start_time) === t,
                    )
                    .sort(
                      (a, b) =>
                        roomName(a).localeCompare(roomName(b)) ||
                        a.name.localeCompare(b.name),
                    )
                    .map(renderCard)}
                </div>
              ))}
          </div>
        </section>

        <section
          aria-label="Horario semanal"
          className="hidden min-w-0 flex-[3_1_640px] rounded-3xl bg-white p-4 sm:block"
        >
          <div className="overflow-x-auto">
            <div className="flex min-w-[720px] flex-col gap-2">
              <div
                className="grid gap-2 text-sm font-bold text-muted"
                style={{
                  gridTemplateColumns: `64px repeat(${days.length}, minmax(0, 1fr))`,
                }}
              >
                <div />
                {days.map((d) => (
                  <div key={d} className="px-1.5 py-1">
                    {DAY_NAMES.at(d - 1)}
                  </div>
                ))}
              </div>

              {times.map((t) => (
                <div
                  key={t}
                  className="grid gap-2"
                  style={{
                    gridTemplateColumns: `64px repeat(${days.length}, minmax(0, 1fr))`,
                  }}
                >
                  <div className="pt-3 text-sm font-bold">{t}</div>
                  {days.map((d) => {
                    const list = series
                      .filter(
                        (x) => x.weekday === d && hhmm(x.start_time) === t,
                      )
                      .sort(
                        (a, b) =>
                          roomName(a).localeCompare(roomName(b)) ||
                          a.name.localeCompare(b.name),
                      );
                    if (list.length === 0)
                      return (
                        <div
                          key={d}
                          className="min-h-[118px] rounded-2xl border border-dashed border-line"
                        />
                      );
                    return (
                      <div key={d} className="flex flex-col gap-2">
                        {list.map(renderCard)}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </section>

        {purpose === "trial" && trial ? (
          <aside
            aria-label="Tu clase de prueba"
            className="flex min-w-0 flex-[1_1_300px] flex-col gap-4 rounded-3xl bg-white p-5"
          >
            <h2 className="font-display text-xl font-bold">
              Tu clase de prueba
            </h2>

            {account.email &&
            account.trialAvailable === false &&
            step !== "done" ? (
              <>
                <p className="text-sm leading-relaxed">
                  La clase de prueba es solo para alumnos nuevos y ya la has
                  usado. Puedes elegir tu abono mensual.
                </p>
                <button
                  type="button"
                  onClick={() => switchPurpose("abono")}
                  className="h-13 rounded-2xl bg-accent font-bold text-on-accent"
                >
                  Ver abonos
                </button>
              </>
            ) : (
              <>
                {n === 0 ? (
                  <p className="text-sm leading-relaxed text-muted">
                    Toca una clase en el horario. Solo puedes elegir una.
                  </p>
                ) : (
                  (() => {
                    const s = byId(selected[0]);
                    return (
                      <div className="rounded-xl bg-paper px-3 py-2.5">
                        <div className="text-sm font-bold">{s.name}</div>
                        <div className="text-xs text-muted">
                          {formatDay(
                            trialDate ??
                              nextDate(s.weekday, hhmm(s.start_time)),
                          )}{" "}
                          · {hhmm(s.start_time)}
                          {s.level ? ` · ${s.level}` : ""}
                        </div>
                      </div>
                    );
                  })()
                )}

                <div className="flex items-baseline justify-between border-t border-line pt-3">
                  <span className="text-sm font-semibold">Clase de prueba</span>
                  <span className="font-display text-3xl font-bold">
                    {formatPrice(trial.price_cents, studio.currency)}
                  </span>
                </div>
                <p className="-mt-2 text-xs text-muted">
                  Sin matrícula. Si te gusta, después eliges tu abono.
                </p>

                {step === "done" ? (
                  <div className="rounded-xl bg-ok-soft px-3 py-3 text-sm font-semibold text-ok-text">
                    ¡Reservada! Te esperamos el{" "}
                    {trialDate ? formatDay(trialDate) : "día de la clase"}.
                  </div>
                ) : step === "email" ? (
                  <form onSubmit={onSendLink} className="flex flex-col gap-2">
                    <label htmlFor="trial-email" className="text-sm font-bold">
                      Tu email
                    </label>
                    <input
                      id="trial-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="nombre@email.com"
                      className="h-12 rounded-xl border border-line px-3 text-base outline-none focus:border-ink"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="h-13 rounded-2xl bg-accent text-base font-bold text-on-accent disabled:opacity-40"
                    >
                      {busy ? "Enviando…" : "Enviarme el enlace"}
                    </button>
                  </form>
                ) : step === "sent" ? (
                  <div className="rounded-xl bg-paper px-3 py-3 text-sm leading-relaxed">
                    Te hemos enviado un enlace a <b>{emailInput}</b>. Ábrelo en
                    este mismo dispositivo para confirmar tu clase.
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={onContinue}
                    disabled={n === 0 || busy}
                    className="h-13 rounded-2xl bg-accent text-base font-bold text-on-accent disabled:opacity-40"
                  >
                    {busy
                      ? "Reservando…"
                      : account.email
                        ? "Reservar clase de prueba"
                        : "Continuar"}
                  </button>
                )}
              </>
            )}

            {error && (
              <p className="rounded-xl bg-accent-soft px-3 py-2 text-sm font-semibold text-accent-text">
                {error}
              </p>
            )}
            {account.email && (
              <p className="text-xs text-muted">
                Has entrado como {account.email} ·{" "}
                <button
                  type="button"
                  onClick={account.signOut}
                  className="underline"
                >
                  Salir
                </button>
              </p>
            )}
            <p className="text-xs leading-relaxed text-muted">
              El pago online llegará pronto; de momento pagas en el estudio.
            </p>
          </aside>
        ) : (
          <aside
            id="mi-abono"
            aria-label="Tu abono"
            className="flex w-full min-w-0 scroll-mt-4 flex-col gap-4 rounded-3xl bg-white p-5 sm:w-auto sm:flex-[1_1_300px]"
          >
            <h2 className="font-display text-xl font-bold">Tu abono mensual</h2>

            {n === 0 && (
              <p className="text-sm leading-relaxed text-muted">
                Aún no has elegido clases. Toca una clase en el horario para
                añadirla.
                {canTrial && trial && (
                  <>
                    {" "}
                    ¿Primera vez?{" "}
                    <button
                      type="button"
                      onClick={() => switchPurpose("trial")}
                      className="font-semibold text-accent-text underline"
                    >
                      Prueba una clase por{" "}
                      {formatPrice(trial.price_cents, studio.currency)}
                    </button>
                    .
                  </>
                )}
              </p>
            )}

            <ul className="flex flex-col gap-2">
              {selected.map((id) => {
                const s = byId(id);
                return (
                  <li
                    key={id}
                    className="flex items-center justify-between gap-2 rounded-xl bg-paper py-2 pl-3 pr-1"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-bold">{s.name}</div>
                      <div className="text-xs text-muted">
                        {DAY_NAMES.at(s.weekday - 1)}, {hhmm(s.start_time)}
                        {s.level ? ` · ${s.level}` : ""}
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label={`Quitar ${s.name}`}
                      onClick={() => toggle(s)}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-muted hover:text-ink"
                    >
                      ✕
                    </button>
                  </li>
                );
              })}
            </ul>

            {tiers.length > 0 && (
              <div className="flex flex-col gap-1 border-t border-line pt-3">
                {tiers.map((t) => (
                  <div
                    key={t.plan.id}
                    className={`flex justify-between rounded-lg px-2 py-1.5 text-sm ${
                      tier?.plan.id === t.plan.id
                        ? "bg-accent-soft font-bold text-accent-text"
                        : "text-muted"
                    }`}
                  >
                    <span>{t.label}</span>
                    <span>
                      {formatPrice(t.plan.price_cents, studio.currency)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-baseline justify-between">
              <span className="text-sm font-semibold">
                {n === 0
                  ? "0 clases"
                  : isFullPass(tier)
                    ? `Full pass · ${n} ${n === 1 ? "clase" : "clases"}`
                    : n === 1
                      ? "1 clase por semana"
                      : `${n} clases por semana`}
              </span>
              <span className="font-display text-3xl font-bold">
                {formatPrice(tier?.plan.price_cents ?? 0, studio.currency)}
              </span>
            </div>
            <div className="-mt-3 text-right text-xs text-muted">al mes</div>

            {n > 0 &&
              quote &&
              !account.mine &&
              (partial || quote.offer_next) && (
                <div className="flex flex-col gap-2 border-t border-line pt-3 text-sm">
                  {quote.offer_next ? (
                    <fieldset className="flex flex-col gap-2">
                      <legend className="mb-1 font-bold">
                        ¿Cuándo empiezas?
                      </legend>
                      {(
                        [
                          [
                            false,
                            "Empezar ya",
                            `${quote.sessions_left} ${quote.sessions_left === 1 ? "clase" : "clases"} hasta el ${dayMonth(quote.period_end)} · ${formatPrice(quote.first_cents, studio.currency)}`,
                          ],
                          [
                            true,
                            `Empezar el ${dayMonth(quote.next_start)}`,
                            `Mes completo · ${formatPrice(quote.next_cents, studio.currency)}`,
                          ],
                        ] as const
                      ).map(([next, label, hint]) => (
                        <label
                          key={label}
                          className={`flex cursor-pointer gap-2 rounded-xl border p-3 ${startNext === next ? "border-2 border-ink" : "border-line"}`}
                        >
                          <input
                            type="radio"
                            name="start"
                            checked={startNext === next}
                            onChange={() => setStartNext(next)}
                            className="mt-1 h-4 w-4"
                          />
                          <span>
                            <b className="block">{label}</b>
                            <span className="text-xs text-muted">{hint}</span>
                          </span>
                        </label>
                      ))}
                    </fieldset>
                  ) : (
                    <div className="rounded-xl bg-paper px-3 py-2.5">
                      <div className="flex items-baseline justify-between gap-2">
                        <b>Este mes empiezas a mitad</b>
                        <b className="text-base">
                          {formatPrice(quote.first_cents, studio.currency)}
                        </b>
                      </div>
                      <p className="text-xs text-muted">
                        Quedan {quote.sessions_left} de {quote.sessions_total}{" "}
                        clases hasta el {dayMonth(quote.period_end)}. Desde el{" "}
                        {dayMonth(quote.next_start)}:{" "}
                        {formatPrice(quote.next_cents, studio.currency)} al mes.
                      </p>
                    </div>
                  )}
                </div>
              )}

            {n > 0 && studio.enrollment_fee_cents > 0 && (
              <div className="flex flex-col gap-2 border-t border-line pt-3">
                <div className="flex items-baseline justify-between text-sm">
                  <span className={feeDue ? "font-semibold" : "text-muted"}>
                    Matrícula (pago único)
                  </span>
                  <span
                    className={feeDue ? "font-bold" : "text-muted line-through"}
                  >
                    {formatPrice(studio.enrollment_fee_cents, studio.currency)}
                  </span>
                </div>
                {feeDue ? (
                  <>
                    <div className="flex items-baseline justify-between">
                      <span className="text-sm font-bold">Hoy pagas</span>
                      <span className="text-xl font-bold">
                        {formatPrice(
                          (payNow ?? tier?.plan.price_cents ?? 0) +
                            studio.enrollment_fee_cents,
                          studio.currency,
                        )}
                      </span>
                    </div>
                    {!account.email && account.enabled && (
                      <p className="text-xs leading-relaxed text-muted">
                        ¿Ya eres alumno/a? Entra con tu email al continuar y, si
                        tu matrícula sigue vigente, se descuenta.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-xs font-semibold text-ok-text">
                    Ya eres alumno/a: no pagas matrícula.
                  </p>
                )}
              </div>
            )}

            {hint && (
              <div className="rounded-xl bg-ok-soft px-3 py-2.5 text-sm font-semibold text-ok-text">
                {hint}
              </div>
            )}

            {n > 0 && mode === "choice" && !account.mine?.paidAtSchool && (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-sm font-bold">
                  ¿Cómo quieres pagar?
                </legend>
                {[
                  [
                    true,
                    "Cada mes automáticamente",
                    "Se renueva solo con las mismas clases. Cancela o cambia cuando quieras.",
                  ],
                  [
                    false,
                    "Solo este mes",
                    "Válido un mes. El mes que viene eliges tus clases de nuevo.",
                  ],
                ].map(([value, title, help]) => (
                  <label
                    key={String(value)}
                    className={`flex cursor-pointer gap-3 rounded-xl border p-3 ${
                      autoRenew === value
                        ? "border-2 border-accent bg-accent-soft"
                        : "border-line"
                    }`}
                  >
                    <input
                      type="radio"
                      name="renewal"
                      checked={autoRenew === value}
                      onChange={() => setAutoRenew(value as boolean)}
                      className="mt-1 h-4 w-4 accent-accent"
                    />
                    <span>
                      <span className="block text-sm font-bold">
                        {title as string}
                      </span>
                      <span className="block text-xs text-muted">
                        {help as string}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
            {n > 0 && mode === "auto" && (
              <p className="text-xs leading-relaxed text-muted">
                Se renueva automáticamente cada mes. Cancela o cambia cuando
                quieras.
              </p>
            )}
            {n > 0 && mode === "manual" && (
              <p className="text-xs leading-relaxed text-muted">
                Válido un mes. El mes que viene eliges tus clases de nuevo.
              </p>
            )}

            {account.mine?.paidAtSchool ? (
              <div className="flex flex-col gap-2 rounded-xl bg-paper px-3 py-3 text-sm leading-relaxed">
                <p>
                  <b>
                    Tu abono está pagado en la escuela
                    {account.mine.endsOn
                      ? ` hasta el ${new Date(account.mine.endsOn + "T12:00:00").toLocaleDateString("es-ES", { day: "numeric", month: "long" })}`
                      : ""}
                    .
                  </b>{" "}
                  Para cambiar de clases antes, habla con la escuela.
                </p>
                <p>
                  Cómo quieres pagar después (con tarjeta cada mes o en la
                  escuela) lo eliges en{" "}
                  <a
                    href={`/${studio.slug}/cuenta`}
                    className="font-bold underline"
                  >
                    Mi cuenta
                  </a>
                  .
                </p>
              </div>
            ) : null}

            {account.mine &&
              !account.mine.paidAtSchool &&
              changed &&
              classesChanged &&
              change?.is_change &&
              change.change_from && (
                <ChangeNotice change={change} currency={studio.currency} />
              )}

            {account.mine &&
              !account.mine.paidAtSchool &&
              !changed &&
              step !== "done" &&
              account.mine.changeFrom && (
                <p className="rounded-xl bg-paper px-3 py-2.5 text-sm">
                  <b>Cambio programado:</b> desde el{" "}
                  {dayMonth(account.mine.changeFrom)} vas a las clases marcadas.
                  Hasta entonces sigues con las de ahora.
                </p>
              )}

            {account.mine &&
              !account.mine.paidAtSchool &&
              !changed &&
              step !== "done" && (
                <p className="rounded-xl bg-paper px-3 py-2.5 text-sm">
                  {account.mine.autoRenew
                    ? "Tu abono se renueva automáticamente cada mes."
                    : `Tu abono es válido hasta el ${account.mine.endsOn ? new Date(account.mine.endsOn).toLocaleDateString("es-ES", { day: "numeric", month: "long" }) : "final del mes"}.`}
                </p>
              )}

            {step === "done" && !changed ? (
              <div className="rounded-xl bg-ok-soft px-3 py-3 text-sm font-semibold text-ok-text">
                {savedChange?.change_from
                  ? savedChange.added_now
                    ? `¡Listo! Las clases nuevas empiezan ya. Desde el ${dayMonth(savedChange.change_from)} tu abono queda con las clases marcadas.`
                    : `¡Listo! Tus cambios empiezan el ${dayMonth(savedChange.change_from)}. Hasta entonces sigues con tus clases de ahora.`
                  : "¡Listo! Tu abono está guardado. Puedes volver aquí cuando quieras para cambiar de clases."}
              </div>
            ) : step === "email" ? (
              <form onSubmit={onSendLink} className="flex flex-col gap-2">
                <label htmlFor="email" className="text-sm font-bold">
                  Tu email
                </label>
                <input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="nombre@email.com"
                  className="h-12 rounded-xl border border-line px-3 text-base outline-none focus:border-ink"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="h-13 rounded-2xl bg-accent text-base font-bold text-on-accent disabled:opacity-40"
                >
                  {busy ? "Enviando…" : "Enviarme el enlace"}
                </button>
                <p className="text-xs leading-relaxed text-muted">
                  Te enviamos un enlace para entrar, sin contraseña. Tu
                  selección se guarda mientras tanto.
                </p>
              </form>
            ) : step === "sent" ? (
              <div className="rounded-xl bg-paper px-3 py-3 text-sm leading-relaxed">
                Te hemos enviado un enlace a <b>{emailInput}</b>. Ábrelo en este
                mismo dispositivo para confirmar tu abono.
              </div>
            ) : account.mine?.paidAtSchool ? null : (
              <button
                type="button"
                onClick={onContinue}
                disabled={n === 0 || busy || !changed}
                className="h-13 rounded-2xl bg-accent text-base font-bold text-on-accent disabled:opacity-40"
              >
                {busy
                  ? "Guardando…"
                  : !account.email
                    ? "Continuar"
                    : account.mine
                      ? changed
                        ? "Guardar cambios"
                        : "Este es tu abono actual"
                      : "Confirmar abono"}
              </button>
            )}

            {error && (
              <p className="rounded-xl bg-accent-soft px-3 py-2 text-sm font-semibold text-accent-text">
                {error}
              </p>
            )}

            {account.email && (
              <p className="text-xs text-muted">
                Has entrado como {account.email} ·{" "}
                <button
                  type="button"
                  onClick={account.signOut}
                  className="underline"
                >
                  Salir
                </button>
              </p>
            )}
            <p className="text-xs leading-relaxed text-muted">
              El pago online llegará pronto; de momento el estudio te indicará
              cómo pagar. Puedes cambiar de clases o pausar tu abono desde tu
              cuenta, sin escribir a nadie. Cancelación gratis hasta{" "}
              {studio.cancel_hours} h antes de cada clase.
            </p>
            {data.isDemo && (
              <p className="text-xs text-muted">
                Datos de ejemplo{data.demoReason ? ` — ${data.demoReason}` : ""}
                .
              </p>
            )}
          </aside>
        )}

        {purpose === "abono" && n > 0 && step !== "done" && (
          <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white/95 px-4 py-3 backdrop-blur sm:hidden">
            <div className="mx-auto flex max-w-md items-center justify-between gap-3">
              <span className="text-sm">
                <b>
                  {n} {n === 1 ? "clase" : "clases"}
                </b>
                {tier && (
                  <span className="text-muted">
                    {" "}
                    ·{" "}
                    {formatPrice(
                      payNow ?? tier.plan.price_cents,
                      studio.currency,
                    )}
                    {payNow !== null && quote && payNow !== quote.monthly_cents
                      ? " este mes"
                      : "/mes"}
                  </span>
                )}
              </span>
              <a
                href="#mi-abono"
                className="flex h-11 items-center rounded-xl bg-accent px-4 text-sm font-bold text-on-accent"
              >
                Ver mi abono ↓
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Qué pasa al cambiar de clases con el abono en curso (reglas de la escuela). */
function ChangeNotice({
  change,
  currency,
}: {
  change: ChangeQuote;
  currency: string;
}) {
  const dm = (iso: string) =>
    new Date(iso + "T12:00:00").toLocaleDateString("es-ES", {
      day: "numeric",
      month: "long",
    });
  const from = dm(change.change_from!);
  const lastDay = (() => {
    const d = new Date(change.change_from! + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() - 1);
    return dm(d.toISOString().slice(0, 10));
  })();
  const removed = (change.removed?.length ?? 0) > 0;
  return (
    <div className="flex flex-col gap-1.5 rounded-xl bg-accent-soft px-3 py-3 text-sm leading-relaxed">
      {change.added_now ? (
        <p>
          <b>Las clases nuevas empiezan ya.</b>{" "}
          {change.extra_cents > 0
            ? `Por ${change.extra_sessions === 1 ? "la clase que queda" : `las ${change.extra_sessions} clases que quedan`} este mes pagas ${formatPrice(change.extra_cents, currency)} (en la escuela).`
            : "Este mes no pagas nada más."}
          {removed
            ? ` Las que quitas siguen siendo tuyas hasta el ${lastDay}.`
            : ""}
        </p>
      ) : (
        <p>
          <b>Tus cambios empiezan el {from}.</b> Hasta el {lastDay} sigues con
          tus clases de ahora
          {(change.added?.length ?? 0) > 0
            ? "; tu plaza en las nuevas queda reservada desde ya"
            : ""}
          .
        </p>
      )}
      {change.next_plan_name && (
        <p className="text-muted">
          Desde el {from}: {change.next_plan_name} ·{" "}
          {formatPrice(change.next_cents, currency)} al mes.
        </p>
      )}
    </div>
  );
}

function Dot({ color }: { color: string }) {
  return <span className={`h-2 w-2 shrink-0 rounded-full ${color}`} />;
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={`h-2.5 w-2.5 rounded-full ${color}`} />
      {label}
    </span>
  );
}
