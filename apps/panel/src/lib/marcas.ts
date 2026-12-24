// Las dos marcas del cliente. El id es el de la base; el nombre se escribe como en su manual.
export const MARCAS = [
  { id: "dituti", nombre: "Dittuti", color: "var(--marca-dituti)" },
  { id: "partyqueen", nombre: "Party Queen", color: "var(--marca-partyqueen)" },
] as const;
export type MarcaId = (typeof MARCAS)[number]["id"];

// En Effi también hay artículos de otras marcas y artículos sin marca. Solo salen en Ventas, para que el total cuadre.
const OTROS_GRUPOS = [
  { id: "otras", nombre: "Otras marcas", color: "var(--marca-otras)" },
  { id: "sin_marca", nombre: "Sin marca en Effi", color: "var(--marca-sin)" },
] as const;
export const GRUPOS = [...MARCAS, ...OTROS_GRUPOS];

export const esMarca = (x: unknown): x is MarcaId => MARCAS.some((m) => m.id === x);
export const infoMarca = (id: string) => GRUPOS.find((m) => m.id === id) ?? { id, nombre: id, color: "var(--muted)" };

// Pantallas cuyos datos cambian con ?marca=. En las demás la marca solo cambia los colores, y el menú lo avisa.
const CON_MARCA = ["/", "/ventas", "/pedidos"];
export const filtraPorMarca = (ruta: string) => CON_MARCA.some((r) => ruta === r || (r !== "/" && ruta.startsWith(`${r}/`)));
