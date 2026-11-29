import { getSupabase } from "./supabase";

export type StudioExtras = {
  showPrivate: boolean;
  showRooms: boolean;
  gradient: string | null;
};

/** Secciones activas (particulares, alquiler de salas) y degradado de la escuela.
 *  Tolerante: si falta alguna migración, simplemente no se muestran. */
export async function studioExtras(studioId: string): Promise<StudioExtras> {
  const sb = getSupabase();
  if (!sb || studioId === "demo")
    return { showPrivate: false, showRooms: false, gradient: null };
  const [m, g] = await Promise.all([
    sb
      .from("studio_modules")
      .select("module, enabled")
      .eq("studio_id", studioId),
    sb
      .from("studios")
      .select("accent_gradient")
      .eq("id", studioId)
      .maybeSingle(),
  ]);
  const on = Object.fromEntries(
    (m.data ?? []).map((x) => [x.module, x.enabled]),
  );
  return {
    showPrivate: !!on.private,
    showRooms: !!on.room_rental,
    gradient:
      (g.data as { accent_gradient?: string | null } | null)?.accent_gradient ??
      null,
  };
}
