"use client";

import type { SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";

type Note = { id: string; title: string; body: string | null; url: string | null; created_at: string; read_at: string | null };

function ago(iso: string) {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (min < 1) return "ahora";
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `hace ${h} h`;
  return new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "short" });
}

/** Campanita «Mis avisos»: todos los avisos recibidos, para leerlos aunque se borraran del móvil. */
export default function NotificationBell({ sb, studioId }: { sb: SupabaseClient; studioId: string }) {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    const { data: who } = await sb.auth.getUser();
    if (!who.user) return;
    const { data, error } = await sb
      .from("notifications")
      .select("id, title, body, url, created_at, read_at")
      .eq("user_id", who.user.id)
      .or(`studio_id.eq.${studioId},studio_id.is.null`)
      .order("created_at", { ascending: false })
      .limit(30);
    setNotes(error ? null : ((data ?? []) as Note[]));
  }, [sb, studioId]);

  useEffect(() => {
    load();
  }, [load]);

  if (notes === null) return null;
  const unread = notes.filter((n) => !n.read_at).length;

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next && unread > 0) {
      const ids = notes!.filter((n) => !n.read_at).map((n) => n.id);
      await sb.from("notifications").update({ read_at: new Date().toISOString() }).in("id", ids);
      setNotes(notes!.map((n) => (n.read_at ? n : { ...n, read_at: new Date().toISOString() })));
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-label={unread ? `Mis avisos, ${unread} sin leer` : "Mis avisos"}
        className="relative flex h-10 w-10 items-center justify-center rounded-full border border-line bg-white"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0" />
        </svg>
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-[11px] font-bold text-on-accent">
            {unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-line bg-white shadow-lg">
          <div className="border-b border-line px-4 py-3 text-sm font-bold">Mis avisos</div>
          {notes.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted">Todavía no tienes avisos.</p>
          ) : (
            <ul className="max-h-[60vh] overflow-y-auto">
              {notes.map((n) => {
                const inner = (
                  <>
                    <span className="block text-sm font-semibold">{n.title}</span>
                    {n.body && <span className="block text-sm text-muted">{n.body}</span>}
                    <span className="mt-0.5 block text-xs text-muted">{ago(n.created_at)}</span>
                  </>
                );
                return (
                  <li key={n.id} className="border-b border-line last:border-b-0">
                    {n.url ? (
                      <a href={n.url} className="block px-4 py-3 hover:bg-paper">
                        {inner}
                      </a>
                    ) : (
                      <div className="px-4 py-3">{inner}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
