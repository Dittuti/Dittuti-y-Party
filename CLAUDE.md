# CLAUDE.md — Dituti · Party Queen (IMT-CTO-0007)

Proyecto de cliente de IA Master Tech. Todo en **español**: identificadores, comentarios, docs y commits (como effi-connect).

## Reglas
- Nunca credenciales, tokens, API keys ni datos de clientes finales en el repo, en issues o en chats. Van en Supabase Vault,
  `supabase secrets` o variables del alojamiento. `.env` está ignorado.
- La hoja del cliente "WEB - DITTUTI Y PARTY QUEEN" trae accesos en texto plano: no se copian a ningún archivo.
- No se toca nada del cliente (Shopify, Effi, WordPress, dominios, Mercado Pago) sin el sí explícito de Alexander.
- Precios y stock siempre del servidor (Shopify/Effi), nunca del navegador.
- Avisos de webhook (Effi o Shopify) no son confiables aunque la firma sea válida: se relee la API.
- Toda escritura en Effi lleva `idempotency_key`.
- La lógica va en `packages/*` con pruebas (fetch inyectado). Las funciones de Supabase solo cablean.
- Cambiar el cuerpo de `POST api/orden_v` solo en `packages/cod/src/effi-orden.ts` y su prueba.
- Dependencias: versión publicada hace ≥ 2 semanas.

## Conexiones (MCP)
- Solo los servidores `dpq-*` de `.mcp.json`: son los de este cliente. Los conectores de la cuenta de Alexander (Shopify = otra tienda,
  Supabase y Vercel = otra empresa) están apagados aquí a propósito; no se reactivan ni se rodean. Guía: `docs/arnes.md`. Revisar: `/conexiones`.
- Todas con lectura y escritura. El guardián (`.claude/hooks/politica.mjs`) solo frena la cuenta equivocada; si bloquea, se avisa y no se
  busca otro camino. Sigue valiendo: nada del cliente se toca sin el sí de Alexander a la tarea.

## Comandos
- `pnpm test` · `pnpm typecheck` · `pnpm check` · `pnpm dev` (panel en :3100) · `pnpm catalogo` · `pnpm produccion:revisar` (solo lee: qué falta para producción)

- En el PC de Alexander no se instala ni se compila: va al nodo `casa` con `remoto` (zona `/srv/data/dev/dituti-partyqueen`). Comandos en `README.md`.
- GitHub es la fuente. `git pull` antes de empezar; rama, PR y merge al terminar. `/srv/data/repos/dituti-partyqueen` es el clon de Remote Control.

## Documentos
- `docs/entrega.md` (empezar en un equipo nuevo), `docs/plan.md` (fases y criterios), `docs/arquitectura.md`, `docs/diseno.md`, `docs/pendientes-cliente.md`,
  `docs/pendientes-tecnicos.md`, `docs/produccion.md` (guía de salida), `docs/arnes.md` (conexiones MCP), `docs/shopify-paso-a-paso.md` (tiendas, app y transferencia), `docs/referencia/effi-api.md` (API de Effi y sus trampas).
