import Link from "next/link";
import StudioLogo from "./StudioLogo";

/** Cabecera de las páginas públicas de una escuela, con sus secciones. */
export default function StudioHeader({
  name,
  logoUrl,
  slug,
  showPrivate,
  showRooms = false,
  current,
}: {
  name: string;
  logoUrl: string | null;
  slug: string;
  showPrivate: boolean;
  showRooms?: boolean;
  current: "horario" | "particulares" | "salas" | "cuenta";
}) {
  const link = (href: string, label: string, on: boolean) => (
    <Link
      href={href}
      aria-current={on ? "page" : undefined}
      className={`flex h-10 items-center rounded-xl px-3 text-sm font-bold ${on ? "bg-white/15 text-white" : "text-white/75 hover:text-white"}`}
    >
      {label}
    </Link>
  );
  return (
    <header className="bg-ink text-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <StudioLogo name={name} logoUrl={logoUrl} />
          <div className="font-bold">{name}</div>
        </div>
        <nav aria-label="Secciones" className="flex flex-wrap gap-1">
          {link(`/${slug}`, showPrivate || showRooms ? "Clases en grupo" : "Horario", current === "horario")}
          {showPrivate && link(`/${slug}/particulares`, "Clases particulares", current === "particulares")}
          {showRooms && link(`/${slug}/salas`, "Alquiler de salas", current === "salas")}
          {link(`/${slug}/cuenta`, "Mi cuenta", current === "cuenta")}
        </nav>
      </div>
    </header>
  );
}
