"use client";

import { useEffect } from "react";
import { AvisoPantalla, BOTON_AVISO } from "@/components/aviso-pantalla";

export default function ErrorPantalla({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  const codigo = error instanceof Error && "digest" in error ? String(error.digest) : null;
  return (
    <AvisoPantalla titulo="Esta pantalla no cargó" acciones={<button type="button" onClick={() => retry()} className={BOTON_AVISO}>Volver a intentar</button>}>
      Tus datos están a salvo: solo falló al mostrarlos.{codigo && ` Si sigue pasando, reporta el código ${codigo}.`}
    </AvisoPantalla>
  );
}
