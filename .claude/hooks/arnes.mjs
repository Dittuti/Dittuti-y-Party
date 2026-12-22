// Gancho de Claude Code: aplica politica.mjs antes de cada llamada MCP y recuerda, por sesión, qué tienda de Shopify respondió.
// Si algo falla, sale con 2 y la llamada se bloquea.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decidir, esLaTienda, partes, tiendaEsperada } from './politica.mjs';

try {
  const evento = JSON.parse(readFileSync(0, 'utf8'));
  const servidor = partes(evento.tool_name)?.servidor ?? '';
  const tienda = tiendaEsperada(servidor, process.env);
  const huella = createHash('sha256').update(`${evento.session_id}|${servidor}|${tienda}`).digest('hex').slice(0, 24);
  const marca = join(tmpdir(), `dpq-arnes-${process.getuid?.() ?? 0}-${huella}`);

  if (evento.hook_event_name === 'PostToolUse') {
    if (esLaTienda(evento.tool_response, tienda)) {
      writeFileSync(marca, '');
    } else {
      rmSync(marca, { force: true });
      const motivo = `${servidor} no respondió ${tienda ?? 'una tienda configurada'}. No sigas: avisa a Alexander para revisar el inicio de sesión.`;
      console.log(JSON.stringify({ decision: 'block', reason: motivo }));
    }
  } else {
    const r = decidir({ nombre: evento.tool_name, entrada: evento.tool_input, env: process.env, tiendaVerificada: existsSync(marca) });
    if (r) {
      console.log(JSON.stringify({
        hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: r.decision, permissionDecisionReason: r.motivo },
      }));
    }
  }
} catch (e) {
  console.error(`Arnés: no se pudo revisar la llamada (${e.message}).`);
  process.exit(2);
}
