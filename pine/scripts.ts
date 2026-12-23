import type { IndicatorHandle, InputValue, Vela } from '@luxalgo/vela';
import { registerStatePersistence, type WidgetContext } from '@luxalgo/vela/plugin';
import { Dialog } from '@luxalgo/vela/ui';
import { t } from '../app/i18n';
import { escapeHtml, load, save, uid } from '../app/storage';
import { MACRO_PREFIXES, M2_SERIES, macroSymbolSupported, type M2Series } from '../market/macro-catalog';
import { HUNG_MS } from './sandbox';

export type ScriptLanguage = 'pine' | 'pinets-js';
export const LANGUAGE_LABEL: Record<ScriptLanguage, string> = { pine: 'Pine Script', 'pinets-js': 'PineTS (JavaScript)' };

export interface ScriptMeta {
    title: string;
    overlay: boolean;
    kind: 'indicator' | 'strategy' | 'library' | null;
    version: number | null;
}

const VERSION_RE = /^\s*\/\/\s*@version\s*=\s*(\d+)\s*$/m;

export function parseMeta(source: string): ScriptMeta {
    const decl = /^\s*(indicator|strategy|library)\s*\(\s*(?:title\s*[=:]\s*)?(["'`])((?:\\.|(?!\2).)*)\2/m.exec(source);
    const version = VERSION_RE.exec(source);
    const overlay =
        /(?<![\w.$])overlay\s*[:=]\s*true/.test(source) ||
        /^\s*indicator\s*\(\s*(["'`])(?:\\.|(?!\1).)*\1\s*,\s*(["'`])(?:\\.|(?!\2).)*\2\s*,\s*true\b/m.test(source);
    return {
        title: decl ? decl[3]!.replace(/\\(.)/g, '$1').trim() || t('Untitled', 'Sin título') : t('Untitled', 'Sin título'),
        overlay,
        kind: (decl?.[1] as ScriptMeta['kind']) ?? null,
        version: version ? Number(version[1]) : null,
    };
}

export function modeProblem(source: string, language: ScriptLanguage): string | null {
    if (!source.trim()) return t('The editor is empty.', 'El editor está vacío.');
    const meta = parseMeta(source);
    if (language === 'pine') {
        if (meta.version === null) {
            return t(
                'Missing "//@version=5" or "//@version=6" at the top of the script. If this is PineTS (JavaScript) code, switch mode to "PineTS (JavaScript)".',
                'Falta la línea «//@version=5» o «//@version=6» al comienzo del script. Si es código PineTS (JavaScript), cambia el modo a «PineTS (JavaScript)».',
            );
        }
        if (meta.version < 5) {
            return t(
                `Pine Script v${meta.version} is not supported by PineTS (v5 and v6 only). Use "Adapt with AI" to convert it.`,
                `Pine Script v${meta.version} no es compatible con PineTS (solo v5 y v6). Usa «Adaptar con IA» para convertirlo.`,
            );
        }
        if (meta.kind === 'library') {
            return t('Libraries cannot be added directly to the chart; import them from another script.', 'Las librerías (library) no se pueden agregar al gráfico: se importan desde otro script.');
        }
        return null;
    }
    if (meta.version !== null) {
        return t('This code is Pine Script (has //@version). Switch mode to "Pine Script".', 'Este código es Pine Script (tiene //@version). Cambia el modo a «Pine Script».');
    }
    return null;
}

const DATA_SOURCES = ['BINANCE', 'COINBASE', 'HYPERLIQUID'];
const SECURITY_CALL = /request\.security(?:_lower_tf)?\s*\(\s*(?:symbol\s*=\s*)?(["'])((?:\\.|(?!\1).)*)\1/g;
const SYMBOL_TOKEN = /([A-Za-z]\w*):([\w.!-]+(?::[\w.!-]+)?)/g;
const OPERATION = /[*/+()]/;
const isMacroPrefix = (prefix: string): boolean => MACRO_PREFIXES.includes(prefix.toUpperCase());

function securitySymbols(source: string): string[] {
    return [...withoutComments(source).matchAll(SECURITY_CALL)].map((m) => m[2]!);
}

function withoutComments(source: string): string {
    let out = '';
    let quote = '';
    for (let i = 0; i < source.length; i++) {
        const c = source[i]!;
        if (quote) {
            out += c;
            if (c === '\\') out += source[++i] ?? '';
            else if (c === quote) quote = '';
        } else if (c === '"' || c === "'" || c === '`') {
            quote = c;
            out += c;
        } else if (c === '/' && source[i + 1] === '/') {
            while (i < source.length && source[i] !== '\n') i++;
            out += '\n';
        } else if (c === '/' && source[i + 1] === '*') {
            const end = source.indexOf('*/', i + 2);
            i = end < 0 ? source.length : end + 1;
        } else out += c;
    }
    return out;
}

export function unavailableSymbols(source: string): string[] {
    const out = new Set<string>();
    for (const expr of securitySymbols(source)) {
        const tokens = [...expr.matchAll(SYMBOL_TOKEN)];
        const macro = tokens.length > 0 && isMacroPrefix(tokens[0]![1]!);
        for (const tkn of tokens) {
            const prefix = tkn[1]!.toUpperCase();
            const served = isMacroPrefix(prefix)
                ? macro && macroSymbolSupported(prefix, tkn[2]!)
                : !macro && DATA_SOURCES.includes(prefix) && !(prefix === 'HYPERLIQUID' && tkn[2]!.includes(':'));
            if (!served) out.add(`${tkn[1]}:${tkn[2]}`);
        }
    }
    return [...out];
}

export function unsupportedOperations(source: string): string[] {
    const out = new Set<string>();
    for (const expr of securitySymbols(source)) {
        const first = [...expr.matchAll(SYMBOL_TOKEN)][0];
        if (first && !isMacroPrefix(first[1]!) && OPERATION.test(expr)) out.add(expr);
    }
    return [...out];
}

export function dataWarning(source: string): string | null {
    const missing = unavailableSymbols(source);
    const operations = unsupportedOperations(source);
    if (!missing.length && !operations.length) return null;
    const parts: string[] = [];
    if (missing.length) {
        const list = missing.length > 8 ? `${missing.slice(0, 8).join(', ')} ${t('and', 'y')} ${missing.length - 8} ${t('more', 'más')}` : missing.join(', ');
        const hip3 = missing.some((s) => /^HYPERLIQUID:/i.test(s))
            ? t(
                  ' HIP-3 markets (HYPERLIQUID:xyz:...) can be opened on the chart, but cannot be requested via request.security.',
                  ' Los mercados HIP-3 (HYPERLIQUID:xyz:…) se pueden abrir en el gráfico, pero no pedir con request.security.',
              )
            : '';
        parts.push(
            t(
                `This script requests data that Tradingspot by TPFX does not have: ${list}. Available feeds are Binance, Coinbase, Hyperliquid, M2 of ${M2_SERIES.length} economies (ECONOMICS:) and daily FX rates (FX:, FX_IDC:), so those series remain empty.${hip3}`,
                `Este script pide datos que Tradingspot by TPFX no tiene: ${list}. Aquí hay datos de Binance, Coinbase y Hyperliquid, el M2 de ${M2_SERIES.length} economías (ECONOMICS:) y tipos de cambio diarios (FX:, FX_IDC:), así que esas series quedan vacías.${hip3}`,
            ),
        );
    }
    if (operations.length) {
        parts.push(
            t(
                `Operations between exchange symbols (${operations.slice(0, 3).join(', ')}) are not supported: only macro symbols (ECONOMICS:, FX:, FX_IDC:) can be combined.`,
                `Las operaciones entre símbolos de exchanges (${operations.slice(0, 3).join(', ')}) no están disponibles: solo se pueden combinar datos macro (ECONOMICS:, FX:, FX_IDC:).`,
            ),
        );
    }
    return parts.join(' ');
}

export function macroApproximations(source: string): M2Series[] {
    const used = new Set<string>();
    for (const expr of securitySymbols(source)) {
        for (const tkn of expr.matchAll(SYMBOL_TOKEN)) if (tkn[1]!.toUpperCase() === 'ECONOMICS') used.add(tkn[2]!.toUpperCase());
    }
    return M2_SERIES.filter((s) => s.approx && used.has(s.code));
}

export function macroNote(source: string, detailed: boolean): string | null {
    const approx = macroApproximations(source);
    if (!approx.length) return null;
    const codes = (list: M2Series[]): string =>
        list.length > 1 ? `${list.slice(0, -1).map((s) => s.code).join(', ')} ${t('and', 'y')} ${list.at(-1)!.code}` : list[0]!.code;
    if (!detailed) return t(`${codes(approx)} ${approx.length > 1 ? 'are approximations' : 'is an approximation'} (see docs/DATOS-MACRO.md).`, `${codes(approx)} ${approx.length > 1 ? 'son aproximaciones' : 'es una aproximación'} (detalle en docs/DATOS-MACRO.md).`);
    const groups = new Map<string, M2Series[]>();
    for (const s of approx) groups.set(s.approx!, [...(groups.get(s.approx!) ?? []), s]);
    const parts = [...groups].map(([what, list]) => `${codes(list)}: ${what}`);
    return t(
        `Approximate macro series (no free keyless official M2 source): ${parts.join('; ')}.`,
        `Datos macro aproximados (no hay fuente oficial gratuita sin clave con el M2 exacto): ${parts.join('; ')}.`,
    );
}

async function sha256(text: string): Promise<string> {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const consented = (): string[] => load<string[]>('jsConsent', []);

export async function hasConsent(source: string): Promise<boolean> {
    return consented().includes(await sha256(source));
}

async function rememberConsent(source: string): Promise<void> {
    const list = consented().filter(Boolean);
    const hsh = await sha256(source);
    if (!list.includes(hsh)) list.push(hsh);
    save('jsConsent', list.slice(-300));
}

export async function ensureConsent(host: HTMLElement, source: string, title: string): Promise<boolean> {
    if (await hasConsent(source)) return true;
    return new Promise((resolve) => {
        let decided = false;
        const body = document.createElement('div');
        body.className = 'oc-consent';
        body.innerHTML = t(
            `<p><b>"${escapeHtml(title)}"</b> is JavaScript code (PineTS syntax). Running JavaScript means executing an arbitrary program.</p>
             <ul>
               <li>Runs in an isolated sandbox: <b>no network access</b>, no access to app storage, files, cookies or credentials.</li>
               <li>Only receives chart bars and returns plots.</li>
               <li>You can stop it anytime with "Stop"; if blocked over ${HUNG_MS / 1000}s it stops automatically.</li>
             </ul>
             <p class="oc-muted">Only run code you understand or trust. Permission applies to this exact code: if edited, it will ask again.</p>`,
            `<p><b>«${escapeHtml(title)}»</b> es código JavaScript (sintaxis PineTS). Ejecutar JavaScript significa ejecutar un programa arbitrario.</p>
             <ul>
               <li>Se ejecuta en un entorno aislado: <b>sin acceso a la red</b>, sin acceso a los datos guardados de la app, a archivos, cookies ni credenciales.</li>
               <li>Solo recibe las velas del gráfico y devuelve gráficos.</li>
               <li>Puedes detenerlo en cualquier momento con «Detener»; si queda bloqueado más de ${HUNG_MS / 1000} s se detiene solo.</li>
             </ul>
             <p class="oc-muted">Ejecuta solo código que entiendas o de fuentes en las que confíes. El permiso vale para este código exacto: si lo modificas, se volverá a pedir.</p>`,
        );
        const footer = document.createElement('div');
        footer.className = 'oc-dialog-actions';
        const cancel = document.createElement('button');
        cancel.className = 'oc-btn';
        cancel.textContent = t('Cancel', 'Cancelar');
        const ok = document.createElement('button');
        ok.className = 'oc-btn oc-btn-danger';
        ok.textContent = t('I understand the risk, run', 'Entiendo el riesgo, ejecutar');
        footer.append(cancel, ok);
        const finish = (value: boolean): void => {
            if (decided) return;
            decided = true;
            dlg.hide();
            setTimeout(() => dlg.destroy(), 300);
            if (value) void rememberConsent(source).then(() => resolve(true));
            else resolve(false);
        };
        const dlg = new Dialog({
            title: t('Permission to run JavaScript', 'Permiso para ejecutar JavaScript'),
            content: body,
            footer,
            host,
            onOpenChange: (open) => {
                if (!open) finish(false);
            },
        });
        cancel.onclick = () => finish(false);
        ok.onclick = () => finish(true);
        dlg.show();
    });
}

export interface AddScriptOptions {
    language: ScriptLanguage;
    id?: string;
    inputs?: Record<string, InputValue>;
    props?: Record<string, InputValue>;
    libId?: string;
}

export interface AddScriptResult {
    ok: boolean;
    handle: IndicatorHandle | null;
    error: string | null;
}

export const SCRIPT_ID_PREFIX = 'oc-';
const libLinks = new Map<string, string>();

export const libraryIdOf = (indicatorId: string): string | undefined => libLinks.get(indicatorId);

export async function addScript(chart: Vela, source: string, opts: AddScriptOptions): Promise<AddScriptResult> {
    const problem = modeProblem(source, opts.language);
    if (problem) return { ok: false, handle: null, error: problem };
    const meta = parseMeta(source);
    const id = opts.id ?? SCRIPT_ID_PREFIX + uid();
    const res = await chart.runIndicator(source, {
        id,
        language: opts.language,
        inputs: opts.inputs,
        props: opts.props,
        ...(opts.language === 'pinets-js' ? { overlay: meta.overlay, title: meta.title } : {}),
    });
    if (res.ok && res.handle) {
        if (opts.libId) libLinks.set(res.handle.id, opts.libId);
        return { ok: true, handle: res.handle, error: null };
    }
    return { ok: false, handle: null, error: res.error?.message ?? t('Unknown error running script.', 'Error desconocido al ejecutar el script.') };
}

export async function updateScript(handle: IndicatorHandle, source: string): Promise<AddScriptResult> {
    const problem = modeProblem(source, (handle.language as ScriptLanguage) ?? 'pine');
    if (problem) return { ok: false, handle, error: problem };
    const res = await handle.updateCode(source);
    return res.ok ? { ok: true, handle, error: null } : { ok: false, handle, error: res.error?.message ?? t('Could not update indicator.', 'No se pudo actualizar el indicador.') };
}

export const appScripts = (chart: Vela): IndicatorHandle[] =>
    chart.indicators().filter((h) => h.id.startsWith(SCRIPT_ID_PREFIX) && typeof h.source === 'string');

export const scriptTitle = (h: IndicatorHandle): string => (h.source ? parseMeta(h.source).title : h.title);

interface StoredScript {
    id: string;
    source: string;
    language: ScriptLanguage;
    inputs: Record<string, InputValue>;
    props: Record<string, InputValue>;
    visible: boolean;
    libId?: string;
}

let restoreNotice: ((msg: string) => void) | null = null;
export function onRestoreNotice(fn: (msg: string) => void): void {
    restoreNotice = fn;
}

export function registerScriptPersistence(): void {
    registerStatePersistence({
        key: 'oc.scripts',
        scope: 'cell',
        serialize: (ctx) =>
            appScripts(ctx.chart).map<StoredScript>((h) => ({
                id: h.id,
                source: h.source!,
                language: (h.language as ScriptLanguage) ?? 'pine',
                inputs: h.inputValues(),
                props: h.propValues(),
                visible: h.visible,
                ...(libLinks.has(h.id) ? { libId: libLinks.get(h.id) } : {}),
            })),
        restore: (payload, ctx) => {
            if (!Array.isArray(payload)) return;
            void (async () => {
                const live = new Set(ctx.chart.indicators().map((h) => h.id));
                for (const raw of payload as Partial<StoredScript>[]) {
                    if (!raw || typeof raw.source !== 'string' || typeof raw.id !== 'string' || live.has(raw.id)) continue;
                    const language: ScriptLanguage = raw.language === 'pinets-js' ? 'pinets-js' : 'pine';
                    if (language === 'pinets-js' && !(await hasConsent(raw.source))) {
                        restoreNotice?.(t(`Could not restore "${parseMeta(raw.source).title}": JavaScript code requires your permission. Open it from the editor.`, `No se restauró «${parseMeta(raw.source).title}»: el código JavaScript necesita tu permiso. Ábrelo desde el editor.`));
                        continue;
                    }
                    const res = await addScript(ctx.chart, raw.source, {
                        language,
                        id: raw.id,
                        inputs: raw.inputs && typeof raw.inputs === 'object' ? raw.inputs : undefined,
                        props: raw.props && typeof raw.props === 'object' ? raw.props : undefined,
                        libId: typeof raw.libId === 'string' ? raw.libId : undefined,
                    });
                    if (res.ok && res.handle && raw.visible === false) res.handle.setVisible(false);
                    if (!res.ok) restoreNotice?.(t(`Could not restore "${parseMeta(raw.source).title}": ${res.error}`, `No se pudo restaurar «${parseMeta(raw.source).title}»: ${res.error}`));
                }
            })();
        },
    });
}

export function persistSoon(ctx: Pick<WidgetContext, 'stateChanged'>): void {
    ctx.stateChanged();
}
