import type { IndicatorHandle, InputValue, ScriptRun, StrategyTrade, Vela } from '@luxalgo/vela';
import { registerSidePanel } from '@luxalgo/vela/plugin';
import { dateLocale, t } from '../app/i18n';
import { h } from '../app/ui';
import { parseMeta } from '../pine/scripts';

const money = (v: number): string => v.toLocaleString(dateLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (v: number): string => `${v.toLocaleString(dateLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;
const ratio = (v: number): string => v.toLocaleString(dateLocale(), { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const when = (ts: number): string => new Date(ts).toLocaleString(dateLocale(), { dateStyle: 'short', timeStyle: 'short' });

const PROP_KEYS = /^(initial_capital|commission_type|commission_value|default_qty_type|default_qty_value|slippage|pyramiding)$/;
const propLabel = (key: string, fallback?: string): string =>
    ({
        initial_capital: t('Initial capital', 'Capital inicial'),
        commission_type: t('Commission type', 'Tipo de comisión'),
        commission_value: t('Commission value', 'Valor de comisión'),
        default_qty_type: t('Order size type', 'Tipo de tamaño de orden'),
        default_qty_value: t('Order size', 'Tamaño de orden'),
        slippage: t('Slippage (ticks)', 'Deslizamiento (ticks)'),
        pyramiding: t('Pyramiding (max entries)', 'Piramidación (entradas máx.)'),
    })[key] ?? fallback ?? key;

function equitySvg(initial: number, trades: readonly StrategyTrade[]): SVGSVGElement | HTMLElement {
    const closed = trades.filter((tr) => !tr.open && tr.exit && typeof tr.pnl === 'number').sort((a, b) => a.exit!.time - b.exit!.time);
    if (closed.length < 2) return h('div.oc-empty', { text: t('Equity curve appears after 2 or more closed trades.', 'La curva de capital aparece con 2 o más operaciones cerradas.') });
    const pts = [initial];
    for (const tr of closed) pts.push(pts[pts.length - 1]! + tr.pnl!);
    const W = 300;
    const H = 90;
    const min = Math.min(...pts);
    const max = Math.max(...pts);
    const span = max - min || 1;
    const xy = pts.map((v, i) => `${((i / (pts.length - 1)) * W).toFixed(1)},${(H - ((v - min) / span) * (H - 6) - 3).toFixed(1)}`);
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('class', 'oc-equity');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', t('Equity curve', 'Curva de capital'));
    const base = document.createElementNS(ns, 'line');
    const y0 = (H - ((initial - min) / span) * (H - 6) - 3).toFixed(1);
    base.setAttribute('x1', '0');
    base.setAttribute('x2', String(W));
    base.setAttribute('y1', y0);
    base.setAttribute('y2', y0);
    base.setAttribute('class', 'oc-equity-base');
    const area = document.createElementNS(ns, 'polygon');
    area.setAttribute('points', `0,${H} ${xy.join(' ')} ${W},${H}`);
    area.setAttribute('class', 'oc-equity-area');
    const line = document.createElementNS(ns, 'polyline');
    line.setAttribute('points', xy.join(' '));
    line.setAttribute('class', pts[pts.length - 1]! >= initial ? 'oc-equity-line up' : 'oc-equity-line down');
    svg.append(area, base, line);
    return svg;
}

function propEditor(handle: IndicatorHandle): HTMLElement | null {
    const schema = handle.props.filter((p) => PROP_KEYS.test(p.key));
    if (!schema.length) return null;
    const values = handle.propValues();
    const box = h('div.oc-props');
    for (const p of schema) {
        const current = (values[p.key] ?? p.defval) as InputValue;
        const lbl = propLabel(p.key, p.title);
        let input: HTMLInputElement | HTMLSelectElement;
        if (Array.isArray(p.options) && p.options.length) {
            input = h('select.oc-select', { 'aria-label': lbl });
            for (const o of p.options as InputValue[]) input.append(h('option', { value: String(o), text: String(o), selected: String(o) === String(current) }));
        } else {
            input = h('input.oc-input', { type: typeof current === 'number' ? 'number' : 'text', step: 'any', value: String(current ?? ''), 'aria-label': lbl });
        }
        input.addEventListener('change', () => {
            const raw = input.value;
            const v: InputValue = typeof p.defval === 'number' ? Number(raw) : raw;
            handle.setProps({ [p.key]: v });
        });
        box.append(h('label.oc-field', {}, h('span', { text: lbl }), input));
    }
    return box;
}

export function registerStrategyTester(): void {
    registerSidePanel({
        id: 'oc.tester',
        title: t('Strategy Tester', 'Probador de estrategias'),
        icon: 'oc-tester',
        order: 40,
        width: 380,
        resizable: true,
        minWidth: 320,
        maxWidth: 900,
        maximizable: true,
        mount(_ctx, body) {
            body.classList.add('oc-panel', 'oc-tester');
            const content = h('div', { 'data-testid': 'tester' });
            body.append(content);
            let chart: Vela | null = null;
            let selected: string | null = null;
            const last = new Map<string, ScriptRun>();
            let offRun: (() => void) | null = null;
            let pending = 0;

            const strategies = (): IndicatorHandle[] => (chart ? chart.indicators().filter((i) => i.source && parseMeta(i.source).kind === 'strategy') : []);

            async function paint(): Promise<void> {
                const list = strategies();
                content.replaceChildren();
                if (!list.length) {
                    content.append(h('div.oc-empty', { text: t('No strategies on chart. Add one (e.g. "Sample Strategy · EMA Cross" from Indicators → Examples) to see results.', 'No hay estrategias en el gráfico. Agrega una (por ejemplo «Estrategia de ejemplo · Cruce EMA» desde Indicadores → Ejemplos) para ver sus resultados.') }));
                    return;
                }
                if (!selected || !list.some((s) => s.id === selected)) selected = list[0]!.id;
                const sel = h('select.oc-select', { 'aria-label': t('Strategy', 'Estrategia') });
                for (const s of list) sel.append(h('option', { value: s.id, text: parseMeta(s.source!).title, selected: s.id === selected }));
                sel.onchange = () => {
                    selected = sel.value;
                    void paint();
                };
                content.append(sel);
                const handle = list.find((s) => s.id === selected)!;
                const run = last.get(handle.id);
                const st = run?.strategy;
                if (!run || !st) {
                    content.append(h('div.oc-empty', { text: t('Waiting for strategy execution...', 'Esperando la ejecución de la estrategia…') }));
                    return;
                }
                const trades = await run.trades();
                const closed = trades.filter((tr) => !tr.open);
                const total = st.wins + st.losses + st.even;
                const metrics: Array<[string, string, string?]> = [
                    [t('Net Profit', 'Beneficio neto'), `${money(st.netPnl)} (${pct((st.netPnl / st.initialCapital) * 100)})`, st.netPnl >= 0 ? 'up' : 'down'],
                    [t('Closed Trades', 'Operaciones cerradas'), String(total)],
                    [t('Win Rate', '% ganadoras'), total ? pct((st.wins / total) * 100) : '—'],
                    [t('Profit Factor', 'Factor de beneficio'), st.grossLoss !== 0 ? ratio(st.grossProfit / Math.abs(st.grossLoss)) : st.grossProfit > 0 ? '∞' : '—'],
                    [t('Max Drawdown', 'Drawdown máximo'), money(st.maxDrawdown), 'down'],
                    [t('Gross Profit', 'Ganancia bruta'), money(st.grossProfit), 'up'],
                    [t('Gross Loss', 'Pérdida bruta'), money(st.grossLoss), 'down'],
                    [t('Initial Capital', 'Capital inicial'), money(st.initialCapital)],
                    [t('Current Equity', 'Capital actual'), money(st.equity)],
                    [t('Open P&L', 'P&L abierto'), money(st.openPnl), st.openPnl >= 0 ? 'up' : 'down'],
                    [t('Position', 'Posición'), st.position === 0 ? t('Flat', 'Sin posición') : `${st.position > 0 ? t('Long', 'Larga') : t('Short', 'Corta')} ${Math.abs(st.position)} @ ${money(st.avgPrice)}`],
                ];
                if (typeof st.sharpe === 'number') metrics.push(['Sharpe', ratio(st.sharpe)]);
                if (typeof st.sortino === 'number') metrics.push(['Sortino', ratio(st.sortino)]);
                if (typeof st.buyHoldPct === 'number') metrics.push([t('Buy & Hold', 'Comprar y mantener'), pct(st.buyHoldPct)]);
                const commissions = closed.reduce((s, tr) => s + (tr.commission ?? 0), 0);
                if (closed.some((tr) => typeof tr.commission === 'number')) metrics.push([t('Commissions Paid', 'Comisiones pagadas'), money(commissions)]);

                content.append(
                    h('div.oc-metrics', { 'data-testid': 'tester-metrics' }, ...metrics.map(([k, v, cls]) => h('div.oc-metric', {}, h('span', { text: k }), h(cls ? (`b.${cls}` as `b.${string}`) : 'b', { text: v })))),
                    h('h4.oc-sub', { text: t('Equity Curve', 'Curva de capital') }),
                    equitySvg(st.initialCapital, trades),
                );
                const props = propEditor(handle);
                if (props) content.append(h('h4.oc-sub', { text: t('Settings (capital, size, commission)', 'Configuración (capital, tamaño, comisión)') }), props);
                const table = h('table.oc-trades', { 'data-testid': 'tester-trades' });
                table.append(h('tr', {}, ...['#', t('Side', 'Lado'), t('Entry', 'Entrada'), t('Exit', 'Salida'), t('Qty', 'Cant.'), 'P&L'].map((lbl) => h('th', { text: lbl }))));
                [...trades].reverse().slice(0, 300).forEach((tr, i) => {
                    table.append(
                        h(
                            'tr',
                            {},
                            h('td', { text: String(trades.length - i) }),
                            h('td', { text: tr.side === 'long' ? t('Long', 'Largo') : t('Short', 'Corto') }),
                            h('td', { text: `${when(tr.entry.time)} @ ${money(tr.entry.price)}` }),
                            h('td', { text: tr.exit ? `${when(tr.exit.time)} @ ${money(tr.exit.price)}` : t('open', 'abierta') }),
                            h('td', { text: String(tr.qty) }),
                            h(`td.${(tr.pnl ?? 0) >= 0 ? 'up' : 'down'}`, { text: typeof tr.pnl === 'number' ? money(tr.pnl) : '—' }),
                        ),
                    );
                });
                content.append(h('h4.oc-sub', { text: `${t('Trades', 'Operaciones')} (${trades.length})` }), h('div.oc-table-wrap', {}, table));
                content.append(h('p.oc-muted', { text: t('Results calculated by PineTS strategy engine on loaded chart bars. Backtest results do not guarantee future performance.', 'Resultados calculados por el motor de estrategias de PineTS sobre las velas cargadas en el gráfico. Un backtest no garantiza resultados futuros.') }));
            }

            const schedule = (): void => {
                window.clearTimeout(pending);
                pending = window.setTimeout(() => void paint(), 250);
            };

            return {
                onChart(c) {
                    offRun?.();
                    chart = c;
                    last.clear();
                    offRun = c.on('script:run', (run) => {
                        if (run.kind !== 'strategy') return;
                        last.set(run.id, run);
                        schedule();
                    });
                    schedule();
                },
                onOpen: schedule,
                destroy: () => offRun?.(),
            };
        },
    });
}
