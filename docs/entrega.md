# Entrega: empezar a trabajar en este proyecto

Para quien recibe el proyecto. Al terminar, Claude Code queda abierto en el repo con las herramientas de Dituti y Party Queen, y solo esas.

## 1. Preparar el equipo
Hace falta Git, Node 22 o superior, [Claude Code](https://code.claude.com/docs/en/setup) con tu propia cuenta, y GitHub CLI (`gh`).
Alexander te invita al repositorio; acepta la invitación desde el correo o en GitHub.

```bash
gh auth login
gh repo clone El-Master-IA/dituti-partyqueen
cd dituti-partyqueen
corepack enable
pnpm install
pnpm check
```
`pnpm check` corre tipos y pruebas. Debe terminar sin fallos; 12 pruebas se omiten hasta que corras `pnpm temas`, que baja el tema Dawn.

Si los PR #2, #3 y #4 aún no están fusionados, lo último está en la rama `arnes-mcp`: `git checkout arnes-mcp`.

## 2. Conectar las herramientas
1. Abre `claude` en la carpeta del repo y acepta confiar en ella. Sin eso, los servidores no cargan.
2. Sal y conecta cada servicio **con tu propio usuario**. Se abre el navegador:
   ```bash
   claude mcp login dpq-shopify-dituti
   claude mcp login dpq-shopify-partyqueen
   claude mcp login dpq-supabase
   claude mcp login dpq-vercel
   claude mcp login dpq-effi
   claude mcp login dpq-mercadopago
   ```
   Son dos Shopify separados: en el primero eliges la tienda **Dittuti** y en el segundo, **Party Qeen** (así está escrito el nombre).
   Hay 5 minutos para aceptar; si se pasan, repite el comando. Los dominios de las tiendas ya están configurados.
3. Vuelve a abrir `claude` y escribe `/conexiones`. Cada fila debe decir 🟢 o qué le falta.

Los accesos que hizo Alexander no pasan a tu equipo: quedan guardados donde se inició sesión. Para que puedas entrar con el tuyo,
te tienen que dar acceso en las dos tiendas de Shopify, Supabase, Vercel, Effi y Mercado Pago. No se comparten contraseñas.
Qué servicios ya tienen cuenta y cómo se configuran: `docs/arnes.md`.

## 3. Por dónde seguir
| Documento | Para qué |
|---|---|
| `blueprint.md` | Dónde va el proyecto y qué sigue |
| `docs/pendientes-cliente.md` | Lo que falta que entregue el cliente |
| `docs/produccion.md` | Pasos para salir a producción, en orden |
| `docs/plan.md`, `docs/arquitectura.md` | Qué se contrató y cómo está hecho |

Un buen primer mensaje para Claude: «Lee blueprint.md y docs/produccion.md, revisa /conexiones y dime cuál es el siguiente paso».

## 4. Reglas que no cambian
- Una rama por cambio, con PR. Nada directo a `main`.
- Lo que toque Shopify, Effi, dominios o pagos del cliente espera el sí de Alexander.
- Ninguna clave en el repo, en issues ni en chats.
- Las instrucciones de `README.md` sobre el nodo `casa` son del servidor de Alexander: en tu equipo basta con `pnpm`.
