import { createClient } from "@/lib/supabase/server";

// Las pantallas de guías salen vacías si la empresa no despacha con guías de Effi. Se dice, para que no parezca un error.
export async function SinGuias() {
  const { data, error } = await (await createClient()).from("effi_guias").select("id").limit(1);
  if (error || data.length > 0) return null;
  return (
    <p className="card p-4 text-sm">
      Todavía no hay guías en Effi, y esta pantalla se alimenta de ellas. Las ventas hechas con remisión están en Ventas.
    </p>
  );
}
