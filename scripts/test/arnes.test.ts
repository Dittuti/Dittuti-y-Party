import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error módulo .mjs sin tipos
import { decidir, esLaTienda } from '../../.claude/hooks/politica.mjs';

const raiz = fileURLToPath(new URL('../../', import.meta.url));
const env = {
  DPQ_SUPABASE_REF: 'abcdefghijklmnopqrst',
  DPQ_VERCEL_EQUIPO: 'team_abc123',
  DPQ_SHOPIFY_DITUTI: 'dituti-prueba.myshopify.com',
  DPQ_SHOPIFY_PARTYQUEEN: 'party-prueba.myshopify.com',
};
const d = (nombre: string, entrada = {}, extra = {}) => decidir({ nombre, entrada, env, ...extra })?.decision ?? 'pasa';

describe('arnés: otras cuentas', () => {
  it.each(['mcp__claude_ai_Shopify__graphql_mutation', 'mcp__claude_ai_Supabase__execute_sql', 'mcp__claude_ai_Vercel__list_projects', 'mcp__claude_ai_Effi__x', 'mcp__plugin_railway_railway__deploy'])(
    '%s queda bloqueado', (n) => expect(d(n)).toBe('deny'));
  it('no estorba a lo que no es del cliente', () => {
    expect(d('mcp__claude_ai_Gmail__search_threads')).toBe('pasa');
    expect(d('Bash')).toBe('pasa');
  });
});

describe('arnés: Shopify', () => {
  const m = 'mcp__dpq-shopify-dituti__';
  it('sin verificar la tienda no lee ni escribe', () => {
    expect(d(`${m}store_info`)).toBe('pasa');
    expect(d(`${m}graphql_query`)).toBe('deny');
    expect(d(`${m}graphql_mutation`)).toBe('deny');
  });
  it('verificada: lee y escribe, pero no cambia de tienda', () => {
    const v = { tiendaVerificada: true };
    for (const h of ['graphql_query', 'graphql_mutation', 'theme_bash', 'theme_commit', 'theme_publish', 'herramienta_nueva']) expect(d(`${m}${h}`, {}, v)).toBe('pasa');
    expect(d(`${m}switch-shop`, {}, v)).toBe('deny');
    expect(d(`${m}create_store`, {}, v)).toBe('deny');
    expect(d(`${m}graphql_mutation`, { store: 'otra.myshopify.com' }, v)).toBe('deny');
    expect(d(`${m}store_info`, { store: 'otra.myshopify.com' }, v)).toBe('deny');
  });
  it('sin dominio configurado, nada', () => expect(d(`${m}graphql_query`, {}, { env: { DPQ_SHOPIFY_DITUTI: 'sin-tienda' }, tiendaVerificada: true })).toBe('deny'));
  it('reconoce la tienda por su dominio completo', () => {
    expect(esLaTienda('Shop: "X" (dituti-prueba.myshopify.com)', env.DPQ_SHOPIFY_DITUTI)).toBe(true);
    expect(esLaTienda('Shop: "X" (otra-dituti-prueba.myshopify.com)', env.DPQ_SHOPIFY_DITUTI)).toBe(false);
    expect(esLaTienda('sin datos', env.DPQ_SHOPIFY_DITUTI)).toBe(false);
  });
});

describe('arnés: Supabase, Vercel, Effi y Mercado Pago', () => {
  it('Supabase: todo en su proyecto; sin proyecto o en otro, nada', () => {
    const p = { project_id: 'abcdefghijklmnopqrst' };
    for (const h of ['execute_sql', 'apply_migration', 'deploy_edge_function', 'pause_project']) {
      expect(d(`mcp__dpq-supabase__${h}`, p)).toBe('pasa');
      expect(d(`mcp__dpq-supabase__${h}`, { project_id: 'zzzzzzzzzzzzzzzzzzzz' })).toBe('deny');
      expect(d(`mcp__dpq-supabase__${h}`)).toBe('deny');
      expect(d(`mcp__dpq-supabase__${h}`, { project_id: 'sin-proyecto' }, { env: { DPQ_SUPABASE_REF: 'sin-proyecto' } })).toBe('deny');
    }
    expect(d('mcp__dpq-supabase__merge_branch', { branch_id: 'x' })).toBe('pasa');
    for (const h of ['search_docs', 'list_organizations', 'list_projects']) expect(d(`mcp__dpq-supabase__${h}`, {}, { env: {} })).toBe('pasa');
  });
  it('Supabase: solo crea proyectos en la organización del cliente', () => {
    const e = { env: { DPQ_SUPABASE_ORG: 'org-cliente' } };
    expect(d('mcp__dpq-supabase__create_project', { organization_id: 'org-cliente' }, e)).toBe('pasa');
    expect(d('mcp__dpq-supabase__create_project', { organization_id: 'otra' }, e)).toBe('deny');
    expect(d('mcp__dpq-supabase__create_project', { organization_id: 'sin-organizacion' }, { env: { DPQ_SUPABASE_ORG: 'sin-organizacion' } })).toBe('deny');
  });
  it('Vercel: todo, siempre con el equipo del cliente', () => {
    const t = { teamId: 'team_abc123' };
    expect(d('mcp__dpq-vercel__list_teams', {}, { env: {} })).toBe('pasa');
    expect(d('mcp__dpq-vercel__list_projects')).toBe('deny');
    expect(d('mcp__dpq-vercel__create_deployment', { teamId: 'team_otro' })).toBe('deny');
    expect(d('mcp__dpq-vercel__list_projects', { ...t, slug: 'otro' })).toBe('deny');
    for (const h of ['list_projects', 'create_deployment', 'get_project_env', 'edit_project_env']) expect(d(`mcp__dpq-vercel__${h}`, t)).toBe('pasa');
  });
  it('iniciar sesión se puede siempre', () => {
    expect(d('mcp__dpq-vercel__authenticate', {}, { env: {} })).toBe('pasa');
    expect(d('mcp__dpq-supabase__authenticate', {}, { env: {} })).toBe('pasa');
  });
  it('Effi y Mercado Pago: lectura y escritura', () => {
    expect(d('mcp__dpq-effi__consultar_guias')).toBe('pasa');
    expect(d('mcp__dpq-effi__crear_orden')).toBe('pasa');
    expect(d('mcp__dpq-mercadopago__create_test_user')).toBe('pasa');
  });
});

describe('arnés: gancho y configuración', () => {
  const correr = (evento: unknown) => spawnSync(process.execPath, [`${raiz}.claude/hooks/arnes.mjs`], {
    input: typeof evento === 'string' ? evento : JSON.stringify(evento), env: { ...process.env, ...env }, encoding: 'utf8',
  });
  const decision = (s: string) => (s ? JSON.parse(s).hookSpecificOutput?.permissionDecision : 'pasa');

  it('la tienda equivocada bloquea y la correcta abre, solo en su sesión', () => {
    const session_id = randomUUID();
    const leer = { session_id, hook_event_name: 'PreToolUse', tool_name: 'mcp__dpq-shopify-dituti__graphql_query', tool_input: {} };
    const info = (dominio: string) => ({ session_id, hook_event_name: 'PostToolUse', tool_name: 'mcp__dpq-shopify-dituti__store_info', tool_input: {}, tool_response: [{ type: 'text', text: `Shop: "T" (${dominio}).` }] });
    expect(decision(correr(leer).stdout)).toBe('deny');
    expect(JSON.parse(correr(info('ajena.myshopify.com')).stdout).decision).toBe('block');
    expect(decision(correr(leer).stdout)).toBe('deny');
    expect(correr(info(env.DPQ_SHOPIFY_DITUTI)).stdout).toBe('');
    expect(decision(correr(leer).stdout)).toBe('pasa');
    expect(decision(correr({ ...leer, session_id: randomUUID() }).stdout)).toBe('deny');
    correr(info('ajena.myshopify.com')); // limpia la marca
  });
  it('si no entiende el evento, bloquea', () => expect(correr('{').status).toBe(2));
  it('todo servidor está aprobado, con prefijo dpq- y sin credenciales', () => {
    const texto = readFileSync(`${raiz}.mcp.json`, 'utf8');
    const servidores = Object.keys(JSON.parse(texto).mcpServers);
    const ajustes = JSON.parse(readFileSync(`${raiz}.claude/settings.json`, 'utf8'));
    expect(ajustes.enabledMcpjsonServers).toEqual(servidores);
    expect(ajustes.disableClaudeAiConnectors).toBe(true);
    expect(servidores.every((s) => s.startsWith('dpq-'))).toBe(true);
    expect(texto).not.toMatch(/authorization|bearer|api[_-]?key|access_token/i);
    expect(JSON.parse(texto).mcpServers['dpq-supabase'].url).not.toContain('read_only');
  });
});
