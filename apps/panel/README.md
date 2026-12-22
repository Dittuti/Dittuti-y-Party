# Panel PAMT

Panel de Dituti y Party Queen (Next.js 16 App Router, React 19, Tailwind 4, Supabase): pedidos de las dos tiendas con su guía,
datos, novedades, transportadoras, publicidad, dinero y conexiones.

## Variables de entorno

En local van en `apps/panel/.env.local`; en producción, en las variables del alojamiento. Se leen **al compilar**: si cambian, hay que
volver a desplegar.

```bash
NEXT_PUBLIC_SUPABASE_URL=https://<proyecto>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<llave pública>
NEXT_PUBLIC_CUENTA_EFFI=PAMT_CO   # nombre corto de la cuenta de Effi, terminado en _CO
```

La `service_role` nunca va en el panel.

## Comandos (desde la raíz del repo)

```bash
pnpm dev                            # http://localhost:3100
pnpm --filter @dpq/panel typecheck
pnpm --filter @dpq/panel build
pnpm --filter @dpq/panel start      # puerto 3100
```

## Quién ve qué

| Acceso | Ve |
|---|---|
| Dueño | Todo, más Conexiones, Estado de los datos, Cargar archivos y Usuarios |
| Acceso total | Todos los módulos del negocio |
| Por módulos | Solo lo que el dueño marque en Usuarios (pedidos, datos, novedades, transportadoras, dinero) |

La primera persona que se registra queda como dueño. Las demás quedan pendientes hasta que el dueño las apruebe.
El permiso se revisa en la base (RLS y funciones), no solo en el menú. Los módulos están en `src/lib/modulos.ts` y el menú en `src/lib/menu.ts`.
