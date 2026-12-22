# Arquitectura

```
Tienda Shopify (Dituti / Party Queen)
  ├─ Checkout normal ── Mercado Pago ──▶ webhook orders/paid ──▶ shopify-webhook ──▶ Effi orden_v
  ├─ Releasit COD Form ── pedido sin pagar ──▶ webhook orders/create ──▶ shopify-webhook ──(espera 10 min)──▶ Effi orden_v
  └─ Sección cod-form (apagada: la reemplaza Releasit) ──POST──▶ Supabase Function cod-pedido
                                   ├─ Shopify orderCreate (pago pendiente, CONTRAENTREGA)
                                   ├─ Effi POST orden_v (idempotency_key)
                                   └─ cod_pedidos (registro, reintentos)
Effi ──webhooks──▶ effi-webhook ──▶ effi-sync (guías, estados, novedades, wallet → tablas effi_*)
pg_cron cada 5 min ──▶ tiendas-sync
                         ├─ Effi articulo (stock) ──▶ Shopify inventorySetQuantities
                         └─ effi_guias ──▶ Shopify etiquetas effi:* / marcar pagado
Panel (Next.js, alojamiento del cliente) ──RLS──▶ Supabase (pedidos, novedades, wallet, P&G, usuarios)
```

- Contraentrega: desde el 21-dic-2026 lo toma Releasit en las dos tiendas. El formulario propio sigue en el código, apagado; nunca los dos a la vez.
- Medición: apps oficiales de Meta, TikTok y Google para el checkout normal; las compras contraentrega, con los píxeles dentro de Releasit.
  La analítica del tema queda en «Desactivada».
- Secretos: API key de Effi en Vault; tokens de Shopify y sal de IP en `supabase secrets`; nada en el repo.
- Las funciones solo cablean; la lógica (validación, armado de pedidos, inventario, estados) está en `packages/*` con pruebas.
- Base reutilizada de `El-Master-IA/effi-connect` (cliente Effi, reglas de negocio, esquema, funciones y panel).
- `tiendas-sync` responde de inmediato y trabaja en segundo plano; el resultado de cada corrida queda en `dpq_tiendas.ultimo_sync` (panel, Conexiones).
- Cruce pedido ↔ guía: orden de venta → remisión (`auto_ordenes`) → guía (`effi_guias`, documento de referencia tipo remisión).
- Las funciones que no están en el contrato siguen en el repo con `enabled = false` en `supabase/config.toml` y sin tarea programada.
