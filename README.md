# Dituti · Party Queen — tiendas Shopify, contraentrega con Effi y panel

Proyecto **IMT-CTO-0007** de IA Master Tech (SICOMMER INT LLC) para **Comercializadora PAMT SAS**.
Repositorio privado. No contiene claves ni datos personales de clientes finales.

| Pieza | Dónde | Estado |
|---|---|---|
| Catálogo de dittuti.com convertido a CSV de Shopify | `catalogo/` | Listo en borrador (SKU provisionales) |
| Formulario de pago contraentrega (bloque del tema) | `themes/_compartido/` | Listo para instalar |
| Pedido contraentrega → Shopify → Effi | `packages/cod`, `supabase/functions/cod-pedido` | Listo, con pruebas; falta una orden real en Effi |
| Pago en línea (Mercado Pago) → Effi | `packages/cod`, `supabase/functions/shopify-webhook` | Listo, con pruebas |
| Inventario Effi → Shopify y estados de guía → Shopify | `packages/shopify`, `supabase/functions/tiendas-sync` | Listo, con pruebas; falta verlo con datos reales |
| Panel (pedidos, datos, novedades, dinero, LucidBot, conexiones, usuarios) | `apps/panel` + `supabase/migrations` | Listo con datos de demostración; falta conectarlo |
| Salida a producción | `docs/produccion.md`, `pnpm produccion:revisar` | Preparada; espera accesos del cliente |
| Temas de las dos tiendas (Dawn + capa de marca) | `themes/`, `scripts/armar-tema.mjs`, `docs/diseno.md` | Armados y revisados; faltan imágenes y aprobación del cliente |

Plan de trabajo completo: ver el Claude Doc "Plan de trabajo · Dituti y Party Queen" y `docs/plan.md`.

**¿Recibes el proyecto?** Empieza por `docs/entrega.md`.

## Abrirlo en el servidor con Claude Code

| Cómo | Dónde corre | Para qué |
|---|---|---|
| App de Claude o celular → Remote Control **dituti-partyqueen** | `/srv/data/repos/dituti-partyqueen` (servicio `claude-rc@dituti-partyqueen`) | Abrirlo rápido, planear y editar |
| `bash ~/.claude/skills/remote-dev-orchestrator/scripts/remoto.sh sesion dituti-partyqueen` en una terminal | `/srv/data/dev/dituti-partyqueen` (usuario aislado `dev`) | Desarrollar con Claude Code en el nodo |
| Claude Code en el PC, sobre un clon del repo | PC; las pruebas y el build van al nodo `casa` | Trabajo del día a día |

**GitHub es la fuente.** Las dos carpetas del servidor son clones: antes de trabajar, `git pull`; al terminar, rama, PR y merge.
La zona `dev` no tiene credenciales de GitHub: se actualiza desde el PC con `remoto sync dituti-partyqueen subir|traer`.

```bash
R=~/.claude/skills/remote-dev-orchestrator/scripts/remoto.sh
bash $R sync dituti-partyqueen subir                                   # lleva la rama actual al nodo
bash $R run dituti-partyqueen -- pnpm check                            # tipos y pruebas
bash $R run dituti-partyqueen -- pnpm --filter @dpq/panel build        # build del panel
bash $R dev dituti-partyqueen -- pnpm --filter @dpq/panel exec next dev --port 48310   # http://localhost:48310
```

El nodo solo permite puertos locales 48000-48999. Por eso `apps/panel/.env.local` del nodo lleva `TURBOPACK_HILOS=1`
(sin esa línea el build falla con `node process exited before we could connect to it`).

Nada aquí necesita correr en el servidor de forma permanente: el formulario y la sincronización viven en Supabase
(del cliente) y el panel en su alojamiento. En el servidor solo se desarrolla.

## Estructura

```
apps/panel/                 Panel Next.js (base de effi-connect): pedidos, novedades, wallet, P&G, usuarios
packages/effi/              Cliente de la API de Effi (GET con ritmo y reintentos, POST con idempotencia, webhooks)
packages/core/              Reglas de negocio: estados unificados de guía, wallet → P&G, novedades
packages/shopify/           Admin GraphQL, webhooks de Shopify, orderCreate contraentrega, inventario, estados
packages/cod/               Validación del formulario, orquestación del pedido, cuerpo de la orden en Effi
supabase/migrations/        Esquema (effi-connect + migraciones *_dpq_*)
supabase/functions/         effi-sync, effi-webhook, novedades… + cod-pedido, shopify-webhook y tiendas-sync (nuevas)
themes/_compartido/         Sección cod-form, JS y CSS del formulario, departamentos
themes/dituti|partyqueen/   Variables de marca (marca.css) y estructura del home (templates/index.json)
catalogo/                   CSV de importación por tienda + fuente pública de WooCommerce + resumen
scripts/                    catalogo-woo-a-shopify.mjs y utilidades
docs/                       Plan, arquitectura, diseño, pendientes del cliente y técnicos, referencia de Effi
```

## Flujo del pedido contraentrega

**Las dos tiendas usan Releasit COD Form** (21-dic-2026): `shopify-webhook` recibe el pedido, espera 10 minutos por las ofertas posteriores y
crea la orden en Effi. Lo de abajo es el formulario propio, que queda en el código pero apagado; desde el paso 3 es igual para ambos.

1. La clienta abre el formulario en la ficha de producto (`cod-form`) y confirma.
2. `cod-pedido` valida, frena bots (campo trampa + límite por IP), toma **precios y stock de Shopify** (no del navegador)
   y crea el pedido con `orderCreate` (pago pendiente, etiqueta `CONTRAENTREGA`, pasarela "Contraentrega").
3. Crea la orden de venta en Effi (`POST api/orden_v`) con llave de idempotencia `dpq-<marca>-<pedido>`.
   Si Effi falla, el pedido no se pierde: queda `effi_pendiente` y se reintenta.
4. Effi avisa por webhook; `effi-sync` relee la API; `tiendas-sync` pone `effi:<estado>` en el pedido, lo marca pagado al
   entregar y refleja el stock de Effi en Shopify cada 5 minutos.

## Pruebas

`pnpm test` corre todo con vitest y PGlite (todas las migraciones se aplican en memoria). Ninguna prueba llama a Shopify,
a Effi ni a Supabase: los clientes reciben `fetch` falso. Además las migraciones se verificaron contra PostgreSQL real.

## Variables de entorno

Ver `.env.example` (nombres y para qué sirve cada una, sin valores). Resumen de dónde va cada secreto:
tokens de Shopify y sal de IP → `supabase secrets set`; API key de Effi → Vault (`effi_set_api_key`);
claves públicas de Supabase → alojamiento del panel. Nunca en el repo ni en un chat.

## Lo que NO se hace sin el sí de Alexander

Crear tiendas, dominios o cuentas de pago; importar el catálogo; publicar el tema; conectar la API de Effi del
cliente; registrar webhooks; desplegar funciones o el panel; escribirle al cliente.

## Licencia

Código privado de SICOMMER INT LLC. El formulario y el panel parten de componentes propios (effi-connect);
el cliente recibe licencia de uso según la cláusula Duodécima del contrato.
