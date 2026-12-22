---
name: conexiones
description: Verifica que cada servidor MCP dpq-* esté conectado a la cuenta de Dituti o Party Queen y no a la de otro cliente. Usar al empezar a trabajar con Shopify, Supabase, Vercel, Effi o Mercado Pago, tras iniciar sesión en uno, o si alguien pregunta qué está conectado.
---

# Conexiones

Esta revisión solo lee: no crear, cambiar ni publicar nada mientras se verifica.

1. Correr `claude mcp list` y quedarse con las filas `dpq-`. Leer `env` en `.claude/settings.json`: un valor `sin-…` es que aún no se configura.
2. En cada servidor configurado y con sesión iniciada, pedir solo la identidad:
   - `dpq-shopify-*`: `store_info`. Debe responder el dominio de su variable; el guardián lo registra y abre el resto.
   - `dpq-supabase`: `list_organizations` y `list_projects`. Deben estar `DPQ_SUPABASE_ORG` y `DPQ_SUPABASE_REF`. Si salen otras organizaciones, avisar.
   - `dpq-vercel`: `list_teams`. Debe estar `DPQ_VERCEL_EQUIPO`. Si salen otros equipos, avisar: el usuario ve más de un cliente.
   - `dpq-effi` y `dpq-mercadopago`: la herramienta de lectura que muestre la empresa o cuenta (Comercializadora PAMT SAS).
3. Responder con una tabla: servidor, 🟢 conectado a la cuenta correcta, 🟡 falta configurar o iniciar sesión, 🔴 cuenta equivocada, y qué sigue.
   Shopify aparece como conectado sin haber iniciado sesión: sin `store_info` correcto es 🟡.

Con un 🔴: no usar ese servidor y dar a Alexander `claude mcp logout <servidor>` y el inicio de sesión de `docs/arnes.md`.
