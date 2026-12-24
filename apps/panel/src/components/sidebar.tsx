"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Menu, X } from "lucide-react";
import { MENU_AYUDA, MENU_DINERO, MENU_DUENO, MENU_PRINCIPAL, type ItemMenu } from "@/lib/menu";
import { esSocio, tieneModulo, type Acceso } from "@/lib/modulos";
import { Logo } from "./ui";
import { Salir } from "./salir";
import { SelectorMarca } from "./selector-marca";

export function Sidebar({ acceso, email, ultimoSync, porAceptar = 0, hayGuias }: {
  acceso: Acceso; email: string; ultimoSync: string;
  hayGuias: boolean;
  porAceptar?: number; // registros nuevos esperando que el dueño los acepte
}) {
  const esOwner = acceso.rol === "owner";
  const path = usePathname();
  const sp = useSearchParams();
  const [abierto, setAbierto] = useState(false);
  const qs = sp.toString() ? `?${sp.toString()}` : "";

  useEffect(() => setAbierto(false), [path]);

  const item = (it: ItemMenu) => {
    if (it.conGuias && !hayGuias) return null;
    if (it.soloOwner && !esOwner) return null;
    if (it.soloSocios && !esSocio(acceso)) return null;
    if (it.modulo && !tieneModulo(acceso, it.modulo)) return null;
    const activo = it.href === "/" ? path === "/" : path.startsWith(it.href);
    return (
      <Link
        key={it.href}
        href={`${it.href}${qs}`}
        aria-current={activo ? "page" : undefined}
        className={`group flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm transition-colors ${
          activo ? "bg-velo/[0.09] font-medium text-text" : "text-muted hover:text-text hover:bg-velo/[0.04]"
        }`}
      >
        <it.icono size={16} strokeWidth={1.6} className="shrink-0" aria-hidden />
        <span className="flex-1 truncate">{it.label}</span>
        {it.href === "/usuarios" && porAceptar > 0 && <span className="text-[11px] font-bold rounded-full bg-amber px-1.5 py-0.5 text-sobre-estado">{porAceptar}</span>}
      </Link>
    );
  };

  const contenido = (
    <>
      <div className="flex items-center gap-2.5 px-3 pt-5 pb-4">
        <Logo />
        <div className="flex-1 whitespace-nowrap font-display text-sm font-semibold tracking-tight">Panel PAMT</div>
        {hayGuias && tieneModulo(acceso, "guias") && <Link href="/en-vivo" title="Ver la operación en vivo"
          className={`shrink-0 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
            path.startsWith("/en-vivo") ? "border-red/60 bg-red/15 text-text" : "border-red/40 text-red hover:bg-red/10"
          }`}>
          <span className="pulso size-1.5 rounded-full bg-red" />
          En vivo
        </Link>}
      </div>
      <SelectorMarca />
      <nav aria-label="Pantallas" className="flex-1 overflow-y-auto px-2 space-y-5">
        <div className="space-y-0.5">{MENU_PRINCIPAL.map(item)}</div>
        {tieneModulo(acceso, "dinero") && (
          <div>
            <div className="px-3 pb-1.5 text-xs text-muted">Dinero</div>
            <div className="space-y-0.5">{MENU_DINERO.map(item)}</div>
          </div>
        )}
        <div className="space-y-0.5">{MENU_AYUDA.map(item)}</div>
        {/* Lo que nadie más puede ver. */}
        {esOwner && (
          <div className="rounded-xl border border-amber/25 bg-amber/[0.04] py-1.5">
            <div className="px-3 pb-1.5 pt-0.5 text-xs text-amber">Solo para ti</div>
            {/* Alguien se registró y espera que el dueño le diga qué puede ver. */}
            {porAceptar > 0 && (
              <Link href="/usuarios" className="mx-2 mb-1.5 flex items-center gap-2 rounded-lg border border-amber/40 bg-amber/[0.07] px-2.5 py-2 text-xs font-semibold text-amber hover:bg-amber/25">
                <span className="pulso size-1.5 rounded-full bg-amber" />
                {porAceptar === 1 ? "1 registro por aceptar" : `${porAceptar} registros por aceptar`}
              </Link>
            )}
            <div className="space-y-0.5">{MENU_DUENO.map(item)}</div>
          </div>
        )}
      </nav>
      <div className="border-t border-line p-3 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs text-muted" title="Última sincronización con Effi">
          <span className={`size-1.5 rounded-full ${ultimoSync === "sin datos" ? "bg-muted" : "pulso bg-green"}`} />
          Effi {ultimoSync}
        </span>
        <Salir email={email} />
      </div>
    </>
  );

  return (
    <>
      {/* Celular: barra superior con botón de menú */}
      <div className="lg:hidden sticky top-0 z-30 flex items-center justify-between px-4 py-3 border-b border-line bg-bg">
        <div className="flex items-center gap-2">
          <Logo />
          <span className="font-display font-semibold tracking-tight">Panel PAMT</span>
        </div>
        <button onClick={() => setAbierto(!abierto)} className="rounded-xl border border-line p-2 text-muted hover:text-text" aria-label={abierto ? "Cerrar menú" : "Abrir menú"} aria-expanded={abierto}>
          {abierto ? <X size={18} /> : <Menu size={18} />}
        </button>
      </div>
      {abierto && (
        <div className="lg:hidden fixed inset-0 z-40 flex">
          <div className="w-72 max-w-[85vw] h-full flex flex-col bg-panel border-r border-line">{contenido}</div>
          <button className="flex-1 bg-black/50" onClick={() => setAbierto(false)} aria-label="Cerrar menú" />
        </div>
      )}

      {/* Escritorio: menú lateral fijo */}
      <aside className="hidden lg:flex sticky top-0 h-dvh w-64 shrink-0 flex-col border-r border-line bg-bg">
        {contenido}
      </aside>
    </>
  );
}
