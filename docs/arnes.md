# Arnés del cliente: conexiones MCP

Al abrir Claude Code en este repo solo ve las cuentas de Dituti y Party Queen. Los conectores de claude.ai de Alexander quedan apagados
aquí porque apuntan a otros negocios: el 17-dic-2026, Shopify respondía la tienda Biolipo, y Supabase y Vercel, la empresa Kreoon.
En los demás proyectos siguen igual.

## Servidores
| Servidor | Para qué | Qué falta para conectarlo |
|---|---|---|
| `dpq-supabase` | Acceso completo: crear el proyecto, base, migraciones, funciones, ramas, archivos y registros | Conectado en el servidor a «Dittuti's Org», proyecto `dituti-partyqueen` |
| `dpq-vercel` | Panel | Conectado en el servidor al equipo PAMT APP. Falta enlazar GitHub en esa cuenta |
| `dpq-shopify-dituti` | Tienda Dituti | Nada: conectada en el servidor (`dittuti-k218it0g`). Cada equipo inicia su sesión |
| `dpq-shopify-partyqueen` | Tienda Party Queen | Nada: conectada en el servidor (`party-qeen-kna6tybk`). Cada equipo inicia su sesión |
| `dpq-effi` | ERP (cuenta real del cliente) | Conectado en el servidor a PAMT SAS. Cada persona necesita su usuario con conector de IA |
| `dpq-mercadopago` | Pagos | Cuenta de Mercado Pago del cliente |
| `dpq-context7` | Documentación de librerías | Nada: ya funciona |

Todos con lectura y escritura (decisión de Alexander, 17-dic-2026): Claude no pide confirmación por herramienta. Sigue valiendo la regla
de `CLAUDE.md`: nada del cliente se toca sin el sí de Alexander a la tarea.

GitHub va por `gh`. Meta, TikTok y Tag Manager no llevan MCP: el contrato pide píxeles, y esos son identificadores que van en el tema.
WordPress tampoco: basta la exportación CSV de WooCommerce.

## Conectar un servicio
1. **Escribir el identificador** en `env` de `.claude/settings.json` (no son secretos) y reiniciar Claude Code:

   | Variable | Valor |
   |---|---|
   | `DPQ_SUPABASE_ORG` | Identificador de la organización del cliente (`list_organizations`) |
   | `DPQ_SUPABASE_REF` | Los 20 caracteres de la dirección del proyecto |
   | `DPQ_VERCEL_EQUIPO` | `team_…` (Vercel › Settings › General, o `list_teams` tras iniciar sesión) |
   | `DPQ_SHOPIFY_DITUTI`, `DPQ_SHOPIFY_PARTYQUEEN` | `xxxx.myshopify.com`, sin `https://` |

2. **Iniciar sesión**, desde la carpeta del repo, en una terminal:
   ```bash
   claude mcp login dpq-shopify-dituti --no-browser
   ```
   Da un enlace. Se abre en una **ventana privada**, para no entrar con la sesión de otro cliente, y la dirección final (aunque la página
   no cargue) se pega de vuelta en la terminal. Las dos tiendas se conectan por separado: en cada una se elige su tienda.
   **Hay 5 minutos** desde que sale el enlace; si se pasan, se repite el comando.
3. **Verificar** con `/conexiones`.

Effi exige la dirección de retorno exacta: por eso `.mcp.json` lleva un cliente registrado con el puerto fijo 48377 (no es secreto).

El acceso queda guardado en ese equipo, no en el repo. Para quitarlo: `claude mcp logout <servidor>`.

## Qué protege
Solo que Claude actúe en la cuenta equivocada:
- **Shopify** no opera hasta que `store_info` responde el dominio configurado, en cada sesión, y no puede cambiar de tienda ni crear otra.
- **Vercel** exige el equipo del cliente en cada llamada.
- **Supabase** solo crea proyectos en la organización del cliente y solo actúa en el proyecto configurado.
- Los **conectores personales** que chocan con estos servicios quedan bloqueados.

Shopify mantiene sus propios bloqueos (reembolsos, tarjetas de regalo, personal, borrar o publicar el tema activo): esos se hacen en el admin.

Las reglas están en `.claude/hooks/politica.mjs` y sus pruebas en `scripts/test/arnes.test.ts`.

## Límites
- Es un freno contra errores, no una caja fuerte: los permisos de verdad son los del usuario con que se inicia sesión. Conviene entrar con
  usuarios que solo tengan acceso a este cliente.
- En la app de escritorio los conectores de claude.ai no se apagan desde el repo; ahí el guardián bloquea los que chocan.
- Las consultas a pedidos y clientes traen datos personales: se pide lo mínimo y no se copian a archivos, issues ni chats.
