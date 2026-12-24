import Link from "next/link";
import { AvisoPantalla, BOTON_AVISO } from "@/components/aviso-pantalla";

export default function NoEncontrada() {
  return (
    <main>
      <AvisoPantalla titulo="Esta página no existe" acciones={<Link href="/ventas" className={BOTON_AVISO}>Ir a Ventas</Link>}>
        El enlace puede estar mal escrito, o lo que buscas ya no está en el panel.
      </AvisoPantalla>
    </main>
  );
}
