import type { Metadata } from "next";
import { Antonio, Geist, Playfair_Display, Poppins } from "next/font/google";
import "./globals.css";

// Poppins es la fuente de texto de los dos manuales. Los títulos piden The Seasons (Dittuti) y Zawya Pro (Party Queen), que son de
// pago: mientras no haya licencia van sus parientes libres, Playfair Display y Antonio. Geist solo pone las cifras de las tablas.
const poppins = Poppins({ variable: "--font-poppins", subsets: ["latin"], weight: ["400", "500", "600", "700"], display: "swap" });
const playfair = Playfair_Display({ variable: "--font-playfair", subsets: ["latin"], display: "swap", preload: false });
const antonio = Antonio({ variable: "--font-antonio", subsets: ["latin"], display: "swap", preload: false });
const cifras = Geist({ variable: "--font-cifras", subsets: ["latin"], display: "swap" });

export const metadata: Metadata = {
  title: "Panel PAMT",
  description: "Pedidos, guías, novedades y dinero de Dittuti y Party Queen.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="es" className={`${poppins.variable} ${playfair.variable} ${antonio.variable} ${cifras.variable} h-full antialiased`}>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
