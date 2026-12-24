import { Suspense } from "react";
import { redirect } from "next/navigation";
import { createClient, getUsuario } from "@/lib/supabase/server";
import { getFuentes } from "@/lib/effi";
import { haceCuanto } from "@/lib/formato";
import { Sidebar } from "@/components/sidebar";
import { SinAcceso } from "@/components/sin-acceso";
import { TemaMarca } from "@/components/tema-marca";

export default async function PanelLayout({ children }: LayoutProps<"/">) {
  const supabase = await createClient();
  // En paralelo: quién es el usuario y cuándo fue el último sync.
  const [usuario, { data: ultimo }, fuentes] = await Promise.all([getUsuario(), supabase.rpc("app_ultimo_sync"), getFuentes()]);
  if (!usuario) redirect("/login");
  // Recién registrado (espera aprobación), rechazado o desactivado: no entra al panel.
  if (usuario.rol === "pendiente" || usuario.rol === "rechazado" || !usuario.activo) {
    return <SinAcceso motivo={usuario.rol === "pendiente" ? "pendiente" : "sin_acceso"} nombre={usuario.nombre} email={usuario.email} />;
  }
  // Registros nuevos que esperan que el dueño los acepte (se avisan en "Solo para ti").
  const { count: porAceptar } = usuario.rol === "owner"
    ? await supabase.from("app_usuarios").select("user_id", { count: "exact", head: true }).eq("rol", "pendiente")
    : { count: 0 };

  return (
    <Suspense>
      <TemaMarca>
        <Sidebar acceso={usuario} hayGuias={fuentes.guias} email={usuario.email} ultimoSync={haceCuanto(ultimo as string | null)} porAceptar={porAceptar ?? 0} />
        <main className="mx-auto min-w-0 max-w-[1400px] flex-1 px-4 pb-16 sm:px-6 lg:px-8">{children}</main>
      </TemaMarca>
    </Suspense>
  );
}
