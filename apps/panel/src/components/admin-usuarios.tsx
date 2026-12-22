"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Link2, ShieldCheck, UserPlus, Users } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { haceCuanto } from "@/lib/formato";
import { MODULOS, ROLES, type Rol } from "@/lib/modulos";

// Administración de usuarios (solo el dueño). Flujo:
// 1. La persona abre el link /registro y deja nombre, cédula, correo y clave → queda "pendiente" sin ver nada.
// 2. Aquí el dueño la aprueba con acceso total (todas las pantallas) o por módulos, o la rechaza.
// 3. Después puede editar su acceso o desactivarla. Las confirmaciones van en la misma pantalla (el navegador de la
//    app bloquea las ventanas de confirmación).

type Permiso = { cuenta: string; modulos: string[] };
type UsuarioAdmin = {
  user_id: string; email: string; nombre: string | null; cedula: string | null; rol: Rol; activo: boolean; sociedades: string[];
  creado_en: string; aprobado_por: string | null; aprobado_en: string | null; ultimo_ingreso: string | null; permisos: Permiso[];
};
type Cuenta = { slug: string; nombre: string; tipo: string };
type Sociedad = { nombre: string; tipo: string };
export type DatosAdmin = { usuarios: UsuarioAdmin[]; cuentas: Cuenta[]; sociedades: Sociedad[] };
type RolAprobado = keyof typeof ROLES;

const ETIQUETA_ROL: Record<Rol, { texto: string; color: string }> = {
  owner: { texto: "Dueño", color: "var(--blue-2)" },
  socio: { texto: ROLES.socio.nombre, color: "var(--cyan)" },
  empleado: { texto: ROLES.empleado.nombre, color: "var(--green)" },
  pendiente: { texto: "Pendiente", color: "var(--amber)" },
  rechazado: { texto: "Rechazado", color: "var(--red)" },
};

export function AdminUsuarios({ datos, yo }: { datos: DatosAdmin; yo: string }) {
  const router = useRouter();
  const [link, setLink] = useState("/registro");
  const [copiado, setCopiado] = useState(false);
  const [editando, setEditando] = useState<string | null>(null);
  const [verManual, setVerManual] = useState(false);
  useEffect(() => setLink(`${window.location.origin}/registro`), []);

  const pendientes = datos.usuarios.filter((u) => u.rol === "pendiente");
  const resto = datos.usuarios.filter((u) => u.rol !== "pendiente");
  const copiar = async () => {
    try { await navigator.clipboard.writeText(link); setCopiado(true); setTimeout(() => setCopiado(false), 1500); } catch { /* sin portapapeles */ }
  };

  return (
    <div className="space-y-4">
      {/* Link para compartir */}
      <div className="card p-5 flex flex-wrap items-center gap-4" >
        <div className="flex size-11 items-center justify-center rounded-xl bg-blue/15 text-blue-2"><Link2 size={20} /></div>
        <div className="min-w-0 flex-1">
          <div className="font-semibold">Link de registro</div>
          <div className="text-xs text-muted">Envíalo por WhatsApp o correo a tu equipo. Cada persona se registra con nombre, cédula, correo y clave.</div>
          <div className="mt-2 font-mono text-sm text-blue-2 break-all">{link}</div>
        </div>
        <button onClick={copiar} className="inline-flex items-center gap-2 rounded-full border border-blue/50 bg-blue/15 px-4 py-2 text-sm font-semibold hover:bg-blue/25">
          {copiado ? <Check size={16} /> : <Copy size={16} />} {copiado ? "Copiado" : "Copiar link"}
        </button>
      </div>

      {/* Manual corto */}
      <div className="card p-4">
        <button onClick={() => setVerManual(!verManual)} className="flex w-full items-center justify-between text-left">
          <span className="flex items-center gap-2 font-semibold"><ShieldCheck size={18} className="text-green" /> Cómo funcionan los usuarios y permisos</span>
          <span className="text-xs text-muted">{verManual ? "Ocultar" : "Ver"}</span>
        </button>
        {verManual && <Manual />}
      </div>

      {/* Solicitudes */}
      <section className="card p-4">
        <div className="mb-3 flex items-center gap-2">
          <UserPlus size={18} className="text-amber" />
          <span className="font-display text-lg font-semibold">Solicitudes por aprobar</span>
          <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${pendientes.length ? "bg-amber/[0.07] text-amber" : "bg-velo/5 text-muted"}`}>{pendientes.length}</span>
        </div>
        {pendientes.length ? (
          <div className="space-y-3">
            {pendientes.map((u) => (
              <div key={u.user_id} className="rounded-2xl border border-amber/30 bg-amber/[0.04] p-4">
                <Persona u={u} />
                <Editor u={u} cuentas={datos.cuentas} sociedades={datos.sociedades} nuevo onListo={() => router.refresh()} />
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted">No hay solicitudes nuevas. Cuando alguien se registre con el link, aparece aquí.</p>
        )}
      </section>

      {/* Usuarios */}
      <section className="card p-4">
        <div className="mb-3 flex items-center gap-2">
          <Users size={18} className="text-blue-2" />
          <span className="font-display text-lg font-semibold">Usuarios</span>
          <span className="rounded-full bg-velo/5 px-2 py-0.5 text-xs text-muted">{resto.length}</span>
        </div>
        <div className="divide-y divide-line">
          {resto.map((u) => (
            <div key={u.user_id} className="py-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <Persona u={u} />
                <div className="flex flex-wrap items-center gap-2">
                  {u.user_id !== yo && u.rol !== "owner" && (
                    <>
                      <button onClick={() => setEditando(editando === u.user_id ? null : u.user_id)}
                        className="rounded-full border border-line px-3 py-1 text-xs font-semibold text-muted hover:text-text">
                        {editando === u.user_id ? "Cerrar" : u.rol === "rechazado" ? "Aprobar" : "Editar acceso"}
                      </button>
                      {u.rol !== "rechazado" && <BotonActivo u={u} onListo={() => router.refresh()} />}
                    </>
                  )}
                </div>
              </div>
              <Acceso u={u} />
              {editando === u.user_id && (
                <Editor u={u} cuentas={datos.cuentas} sociedades={datos.sociedades} onListo={() => { setEditando(null); router.refresh(); }} />
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function Persona({ u }: { u: UsuarioAdmin }) {
  const r = ETIQUETA_ROL[u.rol] ?? { texto: u.rol, color: "var(--muted)" };
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{u.nombre ?? u.email}</span>
        <span className="rounded-full px-2 py-0.5 text-[11px] font-semibold" style={{ color: r.color, background: "rgba(255,255,255,.06)" }}>{r.texto}</span>
        {!u.activo && <span className="rounded-full bg-red/[0.07] px-2 py-0.5 text-[11px] font-semibold text-red">Desactivado</span>}
      </div>
      <div className="mt-0.5 text-xs text-muted">
        {u.email}{u.cedula ? ` · CC ${u.cedula}` : ""} · se registró {haceCuanto(u.creado_en)}
        {u.ultimo_ingreso ? ` · último ingreso ${haceCuanto(u.ultimo_ingreso)}` : " · nunca ha entrado"}
      </div>
    </div>
  );
}

// Resumen del acceso actual.
function Acceso({ u }: { u: UsuarioAdmin }) {
  const mods = [...new Set(u.permisos.flatMap((p) => p.modulos))];
  const texto = u.rol === "owner" ? "Ve todo y administra usuarios y conexiones."
    : u.rol === "socio" ? "Ve todas las pantallas de las dos tiendas."
    : mods.length ? mods.map((m) => MODULOS.find((x) => x.id === m)?.nombre ?? m).join(", ") : null;
  return texto ? <p className="mt-1.5 text-xs text-muted">{texto}</p> : null;
}

// Aprobar o editar: acceso total o por módulos. Hay una sola empresa y una sola cuenta de Effi para las dos tiendas, así que
// no se pregunta por ellas: se asignan todas las que estén conectadas.
function Editor({ u, cuentas, sociedades, nuevo = false, onListo }: {
  u: UsuarioAdmin; cuentas: Cuenta[]; sociedades: Sociedad[]; nuevo?: boolean; onListo: () => void;
}) {
  const [rol, setRol] = useState<RolAprobado>(u.rol === "socio" ? "socio" : "empleado");
  const [modulos, setModulos] = useState<string[]>([...new Set(u.permisos.flatMap((p) => p.modulos))]);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [rechazar, setRechazar] = useState(false);

  const tiendas = cuentas.filter((c) => c.tipo === "tienda").map((c) => c.slug);
  const alternar = (xs: string[], x: string) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);

  async function guardar() {
    setGuardando(true); setError(null);
    const total = rol === "socio";
    const { error: e } = await createClient().rpc("app_admin_guardar", {
      p_user_id: u.user_id, p_rol: rol,
      p_sociedades: total ? sociedades.filter((s) => s.tipo === "tiendas").map((s) => s.nombre) : [],
      p_cuentas: total ? [] : tiendas,
      // Solo módulos que existen hoy: los de versiones viejas del panel se limpian al guardar.
      p_modulos: total ? [] : modulos.filter((m) => MODULOS.some((x) => x.id === m)),
    });
    setGuardando(false);
    if (e) setError(e.message); else onListo();
  }
  async function hacerRechazo() {
    setGuardando(true); setError(null);
    const { error: e } = await createClient().rpc("app_admin_rechazar", { p_user_id: u.user_id });
    setGuardando(false);
    if (e) setError(e.message); else onListo();
  }

  const chip = (on: boolean) =>
    `rounded-xl border px-3 py-2 text-left text-xs transition-colors ${on ? "border-blue bg-blue/25 text-text ring-2 ring-blue/40" : "border-line text-muted hover:text-text"}`;
  return (
    <div className="mt-3 space-y-3 rounded-xl border border-line bg-velo/[0.02] p-3">
      <div>
        <div className="mb-1.5 text-xs text-muted">Acceso</div>
        <div className="grid gap-2 sm:grid-cols-2">
          {(Object.keys(ROLES) as RolAprobado[]).map((r) => (
            <button key={r} type="button" aria-pressed={rol === r} onClick={() => setRol(r)} className={chip(rol === r)}>
              <div className="font-semibold text-sm">{ROLES[r].nombre}</div>
              <div className="mt-0.5">{ROLES[r].detalle}</div>
            </button>
          ))}
        </div>
      </div>

      {rol === "empleado" && (
        <div>
          <div className="mb-1.5 text-xs text-muted">Módulos que puede ver</div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {MODULOS.map((m) => {
              const on = modulos.includes(m.id);
              return (
                <button key={m.id} type="button" aria-pressed={on} onClick={() => setModulos(alternar(modulos, m.id))} className={chip(on)}>
                  <div className="text-sm font-semibold">{on ? "✓ " : ""}{m.nombre}</div>
                  <div className="mt-0.5">{m.detalle}</div>
                </button>
              );
            })}
          </div>
          {!tiendas.length && <p className="mt-2 text-xs text-amber">Primero hay que conectar la cuenta de Effi: sin ella no se pueden dar permisos por módulos.</p>}
        </div>
      )}

      {error && <p className="text-sm text-red">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button onClick={guardar} disabled={guardando} className="rounded-full bg-green px-5 py-2 text-sm font-bold text-sobre-estado disabled:opacity-60">
          {nuevo ? "Aprobar y dar acceso" : "Guardar acceso"}
        </button>
        {nuevo && (rechazar ? (
          <>
            <span className="text-xs text-muted">¿Rechazar esta solicitud?</span>
            <button onClick={hacerRechazo} disabled={guardando} className="rounded-full bg-red px-4 py-2 text-sm font-bold text-sobre-estado">Sí, rechazar</button>
            <button onClick={() => setRechazar(false)} className="rounded-full border border-line px-4 py-2 text-sm text-muted hover:text-text">No</button>
          </>
        ) : (
          <button onClick={() => setRechazar(true)} className="rounded-full border border-red/40 px-4 py-2 text-sm font-semibold text-red hover:bg-red/10">Rechazar</button>
        ))}
      </div>
    </div>
  );
}

function BotonActivo({ u, onListo }: { u: UsuarioAdmin; onListo: () => void }) {
  const [confirmar, setConfirmar] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function cambiar() {
    const { error: e } = await createClient().rpc("app_admin_activo", { p_user_id: u.user_id, p_activo: !u.activo });
    setConfirmar(false);
    if (e) setError(e.message); else onListo();
  }
  if (confirmar) {
    return (
      <span className="flex items-center gap-1.5 text-xs">
        {u.activo ? "¿Quitarle el acceso?" : "¿Devolverle el acceso?"}
        <button onClick={cambiar} className={`rounded-full px-3 py-1 font-bold ${u.activo ? "bg-red text-sobre-estado" : "bg-green text-sobre-estado"}`}>Sí</button>
        <button onClick={() => setConfirmar(false)} className="rounded-full border border-line px-3 py-1 text-muted">No</button>
      </span>
    );
  }
  return (
    <>
      <button onClick={() => setConfirmar(true)}
        className={`rounded-full border px-3 py-1 text-xs font-semibold ${u.activo ? "border-red/40 text-red hover:bg-red/10" : "border-green/40 text-green hover:bg-green/10"}`}>
        {u.activo ? "Desactivar" : "Activar"}
      </button>
      {error && <span className="text-xs text-red">{error}</span>}
    </>
  );
}

function Manual() {
  return (
    <div className="mt-3 grid gap-3 text-sm md:grid-cols-2">
      <div className="space-y-2">
        <div className="font-semibold">Paso a paso</div>
        <ol className="list-decimal space-y-1 pl-5 text-muted">
          <li>Copia el <b className="text-text">link de registro</b> y envíaselo a la persona.</li>
          <li>Ella se registra con <b className="text-text">nombre, cédula, correo y clave</b>. Queda pendiente y no ve nada.</li>
          <li>Su solicitud aparece aquí en <b className="text-text">Solicitudes por aprobar</b>.</li>
          <li>Eliges <b className="text-text">qué puede ver</b>, y pulsas <b className="text-text">Aprobar y dar acceso</b>.</li>
          <li>La persona entra con su correo y clave y solo ve lo que le diste. Puedes cambiarlo o desactivarla cuando quieras.</li>
        </ol>
      </div>
      <div className="space-y-2">
        <div className="font-semibold">Accesos</div>
        <ul className="space-y-1 text-muted">
          <li><b className="text-text">Dueño:</b> ve todo y administra usuarios, conexiones y cargas.</li>
          <li><b className="text-text">Acceso total:</b> ve todas las pantallas de las dos tiendas, sin administrar.</li>
          <li><b className="text-text">Por módulos:</b> entra solo a lo que marques (por ejemplo, Pedidos y Datos).</li>
        </ul>
      </div>
    </div>
  );
}
