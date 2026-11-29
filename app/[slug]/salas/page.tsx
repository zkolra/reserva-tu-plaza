import { Suspense } from "react";
import { notFound } from "next/navigation";
import StudioHeader from "@/components/StudioHeader";
import { supabaseConfig } from "@/lib/config";
import { loadRooms } from "@/lib/rooms";
import { studioExtras } from "@/lib/sections";
import { themeVars } from "@/lib/theme";
import RoomBooking from "./RoomBooking";

export const metadata = { title: "Alquiler de salas" };

export default function RoomsPage({ params }: PageProps<"/[slug]/salas">) {
  return (
    <Suspense fallback={<p className="mx-auto max-w-5xl px-6 py-10 text-muted">Cargando…</p>}>
      <Loader params={params} />
    </Suspense>
  );
}

async function Loader({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const data = await loadRooms(slug);
  if (!data || !data.enabled) notFound();
  const extras = await studioExtras(data.studio.id);

  return (
    <div style={themeVars(data.studio.accent_color, extras.gradient)} className="flex flex-1 flex-col">
      <StudioHeader
        name={data.studio.name}
        logoUrl={data.studio.logo_url}
        slug={data.studio.slug}
        showPrivate={extras.showPrivate}
        showRooms
        current="salas"
      />
      <RoomBooking data={data} cfg={supabaseConfig()} />
    </div>
  );
}
