import type { BarRange, DataProvider, OHLCV, ProviderInfo, SymbolDescriptor, SymbolInfo } from '@luxalgo/vela';
import { workspace } from '../app/app';
import { t } from '../app/i18n';
import { FX_CURRENCIES, M2_BY_CODE, M2_SERIES, MACRO_PREFIXES, parseFxPair } from './macro-catalog';
import { bucketOf } from './three-day';

type Point = [time: number, value: number];
type Kind = 'm2' | 'fx';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const MONDAY = 4 * DAY;
const MAX_BARS = 20_000;
const CLIENT_TTL = 30 * MIN;
const RETRY_AFTER = MIN;
const REFRESH_EVERY = 15 * MIN;

const loaded = new Map<string, { until: number; promise: Promise<Point[]> }>();
const told = new Set<string>();

function tell(key: string, text: string, kind: 'info' | 'error'): void {
    if (told.has(key)) return;
    told.add(key);
    workspace()?.toast(text, kind, 12_000);
}

const problems = { failed: new Map<string, string>(), stale: new Set<string>() };
let flushTimer = 0;
const listOf = (xs: string[]): string => (xs.length > 5 ? `${xs.slice(0, 5).join(', ')} ${t('and', 'y')} ${xs.length - 5} ${t('more', 'más')}` : xs.join(', '));

function flushProblems(): void {
    flushTimer = 0;
    const parts: string[] = [];
    if (problems.failed.size) {
        const [reason] = problems.failed.values();
        parts.push(t(`Could not load ${listOf([...problems.failed.keys()])}: ${reason}.`, `No se pudieron cargar ${listOf([...problems.failed.keys()])}: ${reason}.`));
    }
    if (problems.stale.size) {
        parts.push(t(`Official source did not respond: showing last cached copy of ${listOf([...problems.stale])}.`, `La fuente oficial no respondió: se muestra la última copia guardada de ${listOf([...problems.stale])}.`));
    }
    if (parts.length) workspace()?.toast(parts.join(' '), problems.failed.size ? 'error' : 'info', 12_000);
    problems.failed.clear();
    problems.stale.clear();
}

function report(kind: 'failed' | 'stale', series: string, reason = ''): void {
    if (told.has(`${kind}:${series}`)) return;
    told.add(`${kind}:${series}`);
    if (kind === 'failed') problems.failed.set(series, reason);
    else problems.stale.add(series);
    flushTimer ||= window.setTimeout(flushProblems, 1500);
}

const seriesLabel = (kind: Kind, code: string): string => (kind === 'm2' ? `ECONOMICS:${code}` : `${code}/USD`);

function loadSeries(kind: Kind, code: string): Promise<Point[]> {
    const id = `${kind}-${code}`;
    const hit = loaded.get(id);
    if (hit && Date.now() < hit.until) return hit.promise;
    const entry = { until: Date.now() + CLIENT_TTL, promise: Promise.resolve<Point[]>([]) };
    entry.promise = (async () => {
        const res = await fetch(`/api/macro/${kind}/${code}`);
        const body = (await res.json().catch(() => ({}))) as { points?: Point[]; stale?: boolean; source?: string; error?: string };
        if (!res.ok || !Array.isArray(body.points)) throw new Error(body.error ?? `server status ${res.status}`);
        if (body.stale) report('stale', seriesLabel(kind, code));
        return body.points;
    })();
    entry.promise.catch((err: unknown) => {
        entry.until = Date.now() + RETRY_AFTER;
        report('failed', seriesLabel(kind, code), err instanceof Error ? err.message : String(err));
    });
    loaded.set(id, entry);
    return entry.promise;
}

type Node =
    | { k: 'num'; v: number }
    | { k: 'series'; kind: Kind; code: string }
    | { k: 'neg'; a: Node }
    | { k: 'op'; op: '+' | '-' | '*' | '/'; a: Node; b: Node };

const TOKEN = /\s*(?:(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([A-Za-z_][A-Za-z0-9_]*(?::[A-Za-z0-9_.!]+)?)|([-+*/()]))/y;

function symbolNode(text: string, ownPrefix: string): Node {
    const colon = text.indexOf(':');
    const prefix = (colon < 0 ? ownPrefix : text.slice(0, colon)).toUpperCase();
    const ticker = (colon < 0 ? text : text.slice(colon + 1)).toUpperCase();
    if (!MACRO_PREFIXES.includes(prefix)) {
        throw new Error(t(`"${text}" is not macro data: only ECONOMICS:, FX: and FX_IDC: symbols can be combined`, `«${text}» no es un dato macro: en una operación solo se pueden combinar símbolos ECONOMICS:, FX: y FX_IDC:`));
    }
    if (prefix === 'ECONOMICS') {
        if (!M2_BY_CODE.has(ticker)) throw new Error(`ECONOMICS:${ticker} ${t('unavailable', 'no está disponible')}`);
        return { k: 'series', kind: 'm2', code: ticker };
    }
    const pair = parseFxPair(ticker);
    if (!pair) throw new Error(`${prefix}:${ticker} ${t('unavailable', 'no está disponible')}`);
    const leg = (cur: string): Node => (cur === 'USD' ? { k: 'num', v: 1 } : { k: 'series', kind: 'fx', code: cur });
    return { k: 'op', op: '/', a: leg(pair[0]), b: leg(pair[1]) };
}

function parse(ticker: string, ownPrefix: string): Node {
    const tokens: string[] = [];
    TOKEN.lastIndex = 0;
    let pos = 0;
    const text = ticker.trim();
    while (pos < text.length) {
        TOKEN.lastIndex = pos;
        const m = TOKEN.exec(text);
        if (!m) throw new Error(`Cannot parse "${text}"`);
        tokens.push(m[1] ?? m[2] ?? m[3]!);
        pos = TOKEN.lastIndex;
    }
    let i = 0;
    const peek = (): string | undefined => tokens[i];
    const expr = (): Node => {
        let node = term();
        while (peek() === '+' || peek() === '-') {
            const op = tokens[i++] as '+' | '-';
            node = { k: 'op', op, a: node, b: term() };
        }
        return node;
    };
    const term = (): Node => {
        let node = factor();
        while (peek() === '*' || peek() === '/') {
            const op = tokens[i++] as '*' | '/';
            node = { k: 'op', op, a: node, b: factor() };
        }
        return node;
    };
    const factor = (): Node => {
        const tkn = tokens[i++];
        if (tkn === undefined) throw new Error(`Missing term at end of "${text}"`);
        if (tkn === '-') return { k: 'neg', a: factor() };
        if (tkn === '+') return factor();
        if (tkn === '(') {
            const node = expr();
            if (tokens[i++] !== ')') throw new Error(`Missing ")" in "${text}"`);
            return node;
        }
        if (/^\d/.test(tkn)) return { k: 'num', v: Number(tkn) };
        if (/^[A-Za-z_]/.test(tkn)) return symbolNode(tkn, ownPrefix);
        throw new Error(`Unexpected "${tkn}" in "${text}"`);
    };
    const node = expr();
    if (i < tokens.length) throw new Error(`Unexpected "${tokens[i]}" in "${text}"`);
    return node;
}

function leaves(node: Node, out: Array<{ kind: Kind; code: string }> = []): Array<{ kind: Kind; code: string }> {
    if (node.k === 'series' && !out.some((s) => s.kind === node.kind && s.code === node.code)) out.push(node);
    else if (node.k === 'neg') leaves(node.a, out);
    else if (node.k === 'op') leaves(node.b, leaves(node.a, out));
    return out;
}

function evaluate(node: Node, value: (kind: Kind, code: string) => number): number {
    switch (node.k) {
        case 'num':
            return node.v;
        case 'series':
            return value(node.kind, node.code);
        case 'neg':
            return -evaluate(node.a, value);
        case 'op': {
            const a = evaluate(node.a, value);
            const b = evaluate(node.b, value);
            return node.op === '+' ? a + b : node.op === '-' ? a - b : node.op === '*' ? a * b : a / b;
        }
    }
}

interface Grid {
    start(t: number): number;
    next(slot: number): number;
    approx: number;
}

const fixed = (step: number): Grid => ({ start: (t0) => Math.floor(t0 / step) * step, next: (s) => s + step, approx: step });

function gridOf(timeframe: string): Grid {
    const m = /^(\d*)([a-zA-Z]?)$/.exec(timeframe.trim());
    const n = m && m[1] ? Number(m[1]) : 1;
    if (!m || !(n >= 1)) throw new Error(`Unknown timeframe: ${timeframe}`);
    switch (m[2]) {
        case '':
        case 'm':
            return fixed(n * MIN);
        case 'S':
        case 's':
            return fixed(n * 1000);
        case 'H':
        case 'h':
            return fixed(n * HOUR);
        case 'D':
        case 'd':
            return n === 3 ? { start: bucketOf, next: (s) => s + 3 * DAY, approx: 3 * DAY } : fixed(n * DAY);
        case 'W':
        case 'w': {
            const step = 7 * DAY * n;
            return { start: (t0) => Math.floor((t0 - MONDAY) / step) * step + MONDAY, next: (s) => s + step, approx: step };
        }
        case 'M': {
            const start = (t0: number): number => {
                const d = new Date(t0);
                return Date.UTC(d.getUTCFullYear(), Math.floor(d.getUTCMonth() / n) * n, 1);
            };
            const next = (s: number): number => {
                const d = new Date(s);
                return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1);
            };
            return { start, next, approx: 31 * DAY * n };
        }
        default:
            throw new Error(`Timeframe unavailable for macro data: ${timeframe}`);
    }
}

function slots(grid: Grid, range: BarRange): number[] {
    const now = Date.now();
    const to = Math.min(range.to ?? now, now);
    const limit = Math.min(range.limit ?? MAX_BARS, MAX_BARS);
    let from = range.from ?? to - limit * grid.approx * 1.1;
    from = Math.max(from, to - MAX_BARS * grid.approx);
    const out: number[] = [];
    for (let s = grid.start(from); s <= to && out.length < MAX_BARS * 2; s = grid.next(s)) out.push(s);
    return out.length > limit ? out.slice(-limit) : out;
}

function sampler(points: readonly Point[]): (end: number) => number {
    let i = -1;
    return (end) => {
        while (i + 1 < points.length && points[i + 1]![0] < end) i++;
        return i >= 0 ? points[i]![1] : NaN;
    };
}

export const isMacroProvider = (name: string | undefined): boolean => name === 'economics' || name === 'fx' || name === 'fx_idc';

export class MacroProvider implements DataProvider {
    private readonly parsed = new Map<string, Node>();

    constructor(private readonly name: 'economics' | 'fx' | 'fx_idc') {}

    private expression(ticker: string): Node {
        let node = this.parsed.get(ticker);
        if (!node) {
            node = parse(ticker, this.name.toUpperCase());
            this.parsed.set(ticker, node);
        }
        return node;
    }

    info(): ProviderInfo {
        const displayName = this.name === 'economics' ? t('Macro data', 'Datos macro') : t('Forex', 'Divisas');
        return { name: this.name, displayName, capabilities: { enumerate: this.name !== 'fx_idc', stream: true, symbolInfo: true } };
    }

    async listSymbols(): Promise<SymbolDescriptor[]> {
        if (this.name === 'economics') {
            return M2_SERIES.map((s) => ({ ticker: s.code, description: `M2 Money Supply · ${s.country} (${s.currency})`, type: 'economic' }));
        }
        if (this.name === 'fx') {
            return Object.keys(FX_CURRENCIES)
                .filter((c) => c !== 'USD' && c !== 'FIM')
                .map((c) => ({ ticker: `${c}USD`, description: `${c} / USD · daily`, type: 'forex' }));
        }
        return [];
    }

    async getSymbolInfo(ticker: string): Promise<SymbolInfo | undefined> {
        const node = this.expression(ticker);
        const parts = leaves(node);
        const monthly = parts.some((p) => p.kind === 'm2');
        const single = node.k === 'series' ? M2_BY_CODE.get(node.code) : undefined;
        return {
            ticker,
            description: single ? `M2 Money Supply · ${single.country} (${single.currency})` : ticker,
            type: monthly ? 'economic' : 'forex',
            timezone: 'Etc/UTC',
            session: '24x7',
            ohlc: false,
            volume: false,
            mintick: monthly ? 0.01 : 0.00001,
            currency_code: single?.currency ?? (monthly ? undefined : parseFxPair(ticker)?.[1]),
            timeframes: { finest: '1', default: monthly ? 'M' : 'D' },
        };
    }

    async getBars(ticker: string, timeframe: string, range: BarRange): Promise<OHLCV[]> {
        const node = this.expression(ticker);
        const grid = gridOf(timeframe);
        const parts = leaves(node);
        const slow = window.setTimeout(
            () =>
                tell(
                    'first-download',
                    t(
                        'Downloading official M2 and exchange rate data. First run may take up to a minute; cached afterwards.',
                        'Descargando datos oficiales de M2 y tipos de cambio. La primera vez puede tardar hasta un minuto; después quedan guardados.',
                    ),
                    'info',
                ),
            2500,
        );
        let series: Point[][];
        try {
            series = await Promise.all(parts.map((p) => loadSeries(p.kind, p.code)));
        } finally {
            window.clearTimeout(slow);
        }
        const readers = new Map(parts.map((p, i) => [`${p.kind}-${p.code}`, sampler(series[i]!)] as const));
        const bars: OHLCV[] = [];
        for (const slot of slots(grid, range)) {
            const end = grid.next(slot);
            const current = new Map<string, number>();
            for (const [key, read] of readers) current.set(key, read(end));
            const v = evaluate(node, (kind, code) => current.get(`${kind}-${code}`) ?? NaN);
            if (Number.isFinite(v)) bars.push({ time: slot, open: v, high: v, low: v, close: v });
        }
        return bars;
    }

    subscribe(ticker: string, timeframe: string, onBar: (bar: OHLCV) => void): () => void {
        let last: OHLCV | undefined;
        const timer = window.setInterval(() => {
            this.getBars(ticker, timeframe, { limit: 2 })
                .then((bars) => {
                    const bar = bars[bars.length - 1];
                    if (bar && (bar.time !== last?.time || bar.close !== last.close)) {
                        last = bar;
                        onBar(bar);
                    }
                })
                .catch(() => undefined);
        }, REFRESH_EVERY);
        return () => window.clearInterval(timer);
    }
}
