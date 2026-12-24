// Menú lateral del panel de Dittuti y Party Queen.

import {
  BookOpen, ChartColumn, FileUp, Hourglass, Megaphone, MessageCircle, Plug, RefreshCw, ShoppingBag, Tag, TriangleAlert, Truck, Users, Wallet, WalletCards,
  type LucideIcon,
} from "lucide-react";
import type { ModuloId } from "./modulos";

// Cada pantalla pide un módulo (lib/modulos); las de solo dueño no se pueden dar a nadie más.
export type ItemMenu = {
  href: string;
  label: string;
  icono: LucideIcon;
  soloOwner?: boolean;
  soloSocios?: boolean; // solo el dueño y quienes tienen acceso total (no empleados, aunque tengan el módulo)
  modulo?: ModuloId;
  conGuias?: boolean; // solo tiene datos si en Effi hay guías de transporte
};

export const MENU_PRINCIPAL: ItemMenu[] = [
  { href: "/ventas", label: "Ventas", icono: Tag, modulo: "pedidos" },
  { href: "/pedidos", label: "Pedidos", icono: ShoppingBag, modulo: "pedidos" },
  { href: "/", label: "Datos", icono: ChartColumn, modulo: "resumen" },
  { href: "/novedades", label: "Novedades", icono: TriangleAlert, modulo: "novedades", conGuias: true },
  { href: "/guias", label: "Transportadoras", icono: Truck, modulo: "guias", conGuias: true },
  { href: "/publicidad", label: "Publicidad", icono: Megaphone, modulo: "resumen", soloSocios: true },
  { href: "/lucidbot", label: "LucidBot", icono: MessageCircle, modulo: "pedidos" },
];

export const MENU_DINERO: ItemMenu[] = [
  { href: "/dinero", label: "Dinero", icono: Wallet, modulo: "dinero" },
  { href: "/wallet-en-vivo", label: "Wallet en vivo", icono: WalletCards, modulo: "dinero", conGuias: true },
  { href: "/sin-liquidar", label: "Guías sin liquidar", icono: Hourglass, modulo: "dinero", conGuias: true },
];

export const MENU_AYUDA: ItemMenu[] = [{ href: "/glosario", label: "Glosario", icono: BookOpen }];

export const MENU_DUENO: ItemMenu[] = [
  { href: "/conexiones", label: "Conexiones", icono: Plug, soloOwner: true },
  { href: "/sync", label: "Estado de los datos", icono: RefreshCw, soloOwner: true },
  { href: "/cargas", label: "Cargar archivos", icono: FileUp, soloOwner: true },
  { href: "/usuarios", label: "Usuarios y permisos", icono: Users, soloOwner: true },
];
