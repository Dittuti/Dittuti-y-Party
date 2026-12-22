// Módulos que el dueño le puede dar a un empleado (quien tiene acceso total ve todos y el dueño además administra).
// Cada módulo abre una o varias pantallas del menú.

export const MODULOS = [
  { id: "pedidos", nombre: "Ventas y pedidos", detalle: "Ventas de Effi por marca, pedidos de las dos tiendas y LucidBot", rutas: ["/ventas", "/pedidos", "/lucidbot"] },
  { id: "resumen", nombre: "Datos", detalle: "Ventas, despachos, PyG y utilidad", rutas: ["/"] },
  { id: "novedades", nombre: "Novedades", detalle: "Novedades de las guías y su gestión", rutas: ["/novedades"] },
  { id: "guias", nombre: "Guías y En vivo", detalle: "Transportadoras, ciudades y la operación en vivo", rutas: ["/guias", "/en-vivo"] },
  { id: "dinero", nombre: "Dinero", detalle: "Wallet y PyG, Wallet en vivo y guías sin liquidar", rutas: ["/dinero", "/wallet-en-vivo", "/sin-liquidar"] },
] as const;
export type ModuloId = (typeof MODULOS)[number]["id"];

export type Rol = "owner" | "socio" | "empleado" | "pendiente" | "rechazado";
// En la base el rol se llama "socio"; para este cliente es una persona con acceso total.
export const ROLES: Record<"socio" | "empleado", { nombre: string; detalle: string }> = {
  socio: { nombre: "Acceso total", detalle: "Ve todas las pantallas de las dos tiendas. No administra usuarios ni conexiones" },
  empleado: { nombre: "Por módulos", detalle: "Entra solo a los módulos que marques" },
};

export type Acceso = { rol: Rol; activo: boolean; modulos: string[] };

export const tieneModulo = (u: Acceso, m: ModuloId) =>
  u.activo && (u.rol === "owner" || u.rol === "socio" || (u.rol === "empleado" && u.modulos.includes(m)));

// Dueño y acceso total: pantallas que no se le dan a empleados (p. ej. 📢 Publicidad).
export const esSocio = (u: Acceso) => u.activo && (u.rol === "owner" || u.rol === "socio");

// Primera pantalla a la que el usuario sí puede entrar (para mandarlo ahí si abre una que no tiene).
export function primeraRuta(u: Acceso) {
  const m = MODULOS.find((x) => tieneModulo(u, x.id));
  return m ? m.rutas[0] : "/glosario";
}
