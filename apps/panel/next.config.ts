import type { NextConfig } from "next";

// Dashboard por usuario y en vivo: renderizado dinámico clásico (sin Cache Components),
// para no cachear datos de un usuario en el shell de otro.
const CABECERAS = [
  // Nadie puede meter el panel dentro de otra página para robar clics.
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  headers: async () => [{ source: "/:path*", headers: CABECERAS }],
  experimental: {
    // Caché del navegador de 1 minuto: volver a una pestaña ya vista (mismo filtro) es instantáneo.
    // Es por usuario (vive en su navegador) y los datos de Effi se refrescan cada minuto de todas formas.
    staleTimes: { dynamic: 60 },
    // El nodo de desarrollo solo permite puertos locales 48000-48999 y Turbopack lanza el loader de Tailwind por un
    // puerto cualquiera. Con TURBOPACK_HILOS=1 (en apps/panel/.env.local del nodo) corre en hilos, sin puertos.
    ...(process.env.TURBOPACK_HILOS === "1" ? { turbopackPluginRuntimeStrategy: "forceWorkerThreads" as const } : {}),
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
