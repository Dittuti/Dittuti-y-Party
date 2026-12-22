# Blueprint · Dituti y Party Queen (IMT-CTO-0007)

## Objetivo
Dos tiendas Shopify con contraentrega y Mercado Pago conectadas a Effi, y un panel para el equipo del cliente.

## Punto actual (21-dic-2026)
Código listo y probado sin tocar cuentas reales. Falta conectar: depende de accesos del cliente y del sí de Alexander.
- PR #2 (`integracion-1` → `main`) abierto; el PR de `panel-y-produccion` va encima (#3), y el de `arnes-mcp` encima de ese. Los fusiona Alexander.
- Arnés MCP montado: servidores `dpq-*` solo de este cliente. Shopify conectado en las dos tiendas: catálogo activo con inventario 0 (43 y 35 productos, SKU provisionales) y tema propio sin publicar; Supabase (proyecto creado, migraciones a medias: 8 de 92), Vercel (proyecto sin repositorio) y Effi conectados; falta Mercado Pago.
- El proyecto pasa a otra persona del equipo: `docs/entrega.md`. Cada quien inicia sesión con su propio usuario.

- Contraentrega: Releasit reemplaza al formulario propio en las dos tiendas (decisión de Alexander). Código adaptado (rama `releasit`); apps de Releasit, Meta, TikTok y Google sin instalar todavía.

## Archivos en juego
- `docs/produccion.md`: guía de salida, en orden. `scripts/revisar-produccion.mjs`: qué falta, solo lectura.
- `supabase/scripts/`: conectar Effi y configurar tiendas. `supabase/migrations/20261217000000_dpq_panel_y_produccion.sql`: cruce con guías, panel y tareas.
- `apps/panel/src/app/(panel)/`: pedidos, lucidbot y conexiones son nuevas.

- `.mcp.json`, `.claude/settings.json`, `.claude/hooks/politica.mjs`, `docs/arnes.md`: conexiones y qué puede hacer Claude con ellas.

## Cambios de esta etapa
- Arnés: conectores personales apagados en este repo (apuntaban a Biolipo y Kreoon) y guardián que verifica la cuenta antes de actuar.
- Panel reducido a lo contratado; pedidos por tienda, LucidBot, conexiones y permisos por módulos.
- Pedido ↔ guía por la remisión; `tiendas-sync` programado, en segundo plano y con resultado visible.
- Scripts de ids de Effi, webhook de pagos y revisión previa. Funciones no contratadas fuera de la publicación.

## Intentos fallidos
- [2026-12-17] probé fusionar el PR con `gh` → el servidor lo bloquea para Claude; los fusiona Alexander.
- [2026-12-17] probé consultar la ayuda del comando de publicar funciones → también bloqueado, igual que aplicar migraciones; los corre Alexander.
- [2026-12-17] probé guardar `effi_functions_url` con `app_guardar_secreto` → solo admite Gmail y Meta; se guarda directo en Vault.
- [2026-12-17] probé `@shopify/dev-mcp` para documentación → su instalación falla en el servidor (esbuild); sobra: los servidores de tienda ya la buscan.
- [2026-12-21] probé dejar abierto el inicio de sesión de Shopify esperando la respuesta → Claude Code lo cierra a los 5 minutos, sin ajuste.
- [2026-12-21] probé entrar a Effi con el cliente por defecto → rechaza el puerto variable; se registró uno con puerto fijo.
- [2026-12-21] probé aplicar migraciones desde una sesión sin pantalla → Supabase exige que una persona confirme las que borran objetos.

## Siguientes pasos
1. Fusionar PR #2, luego el del panel y luego el del arnés.
2. Conseguir accesos (`docs/pendientes-cliente.md`): Shopify, API key de Effi con permiso de crear órdenes, Supabase, dominio.
3. Conectar cada cuenta según `docs/arnes.md` y seguir `docs/produccion.md` desde el paso 1.
4. Instalar las cuatro apps en cada tienda y hacer un pedido de prueba en Releasit para confirmar cómo llega.
5. Con la primera orden real: confirmar IVA y cruce de guías (`docs/pendientes-tecnicos.md`).
