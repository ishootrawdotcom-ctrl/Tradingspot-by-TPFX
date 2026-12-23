import type { InputValue, NativeIndicatorInfo } from '@luxalgo/vela';
import { registerWidgetAction, type WidgetContext } from '@luxalgo/vela/plugin';
import { Dialog } from '@luxalgo/vela/ui';
import { t } from '../app/i18n';
import { load, save } from '../app/storage';
import { btn, h, icon } from '../app/ui';
import { editor } from '../pine/editor';
import * as lib from '../pine/library';
import { addLibraryScript } from '../pine/library-panel';
import { LANGUAGE_LABEL, parseMeta } from '../pine/scripts';

type Entry =
    | { key: string; kind: 'native'; type: string; title: string; category: string; words: string; inputs?: Record<string, InputValue> }
    | { key: string; kind: 'script'; id: string; title: string; category: string; words: string; example: boolean };

const CATEGORY_OF: Record<string, string> = {};
const put = (cat: string, types: string[]): void => types.forEach((tp) => (CATEGORY_OF[tp] = cat));
put('ma', ['sma', 'ema', 'moving-average', 'rma', 'zlema', 'vidya', 'lsma', 'ma-cross', 'ema-cross', 'ma-with-ema-cross', 'moving-average-double', 'moving-average-triple', 'moving-average-multiple', 'guppy-multiple-moving-average']);
put('trend', ['supertrend', 'ichimoku-cloud', 'parabolic-sar', 'average-directional-index', 'aroon', 'vortex-indicator', 'trend-strength-index', 'chop-zone', 'williams-alligator', 'gator-oscillator', 'chandelier-exit', 'chande-kroll-stop', 'zigzag', 'linear-regression-slope', 'choppiness-index']);
put('momentum', ['rsi', 'stochastic', 'stochastic-rsi', 'macd', 'ppo', 'awesome-oscillator', 'accelerator-oscillator', 'commodity-channel-index', 'williams-percent-r', 'chande-momentum-oscillator', 'connors-rsi', 'fisher-transform', 'trix', 'true-strength-index', 'smi-ergodic', 'schaff-trend-cycle', 'know-sure-thing', 'coppock-curve', 'detrended-price-oscillator', 'rate-of-change', 'momentum', 'ultimate-oscillator', 'relative-vigor-index', 'balance-of-power', 'elder-ray', 'ttm-squeeze', 'accumulative-swing-index', 'rank-correlation-index']);
put('volatility', ['average-true-range', 'historical-volatility', 'volatility-close-to-close', 'volatility-ohlc', 'volatility-zero-trend', 'chaikin-volatility', 'mass-index', 'standard-deviation', 'standard-error', 'ulcer-index', 'relative-volatility-index', 'volatility-index', 'bandwidth', 'percent-b']);
put('bands', ['bollinger-bands', 'keltner-channels', 'donchian-channels', 'moving-average-channel', 'standard-error-bands', 'ma-envelope']);
put('volume', ['volume', 'vpvr', 'vwap', 'on-balance-volume', 'net-volume', 'accumulation-distribution', 'chaikin-money-flow', 'chaikin-oscillator', 'ease-of-movement', 'force-index', 'klinger-oscillator', 'money-flow-index', 'negative-volume-index', 'positive-volume-index', 'price-volume-trend', 'volume-oscillator', 'pvo', 'volume-flow-indicator', 'intraday-intensity']);

const catLabel = (id: string): string =>
    ({
        fav: t('Favorites', 'Favoritos'),
        all: t('All', 'Todos'),
        ma: t('Moving Averages', 'Medias móviles'),
        trend: t('Trend', 'Tendencia'),
        momentum: 'Momentum',
        volatility: t('Volatility', 'Volatilidad'),
        bands: t('Bands & Channels', 'Bandas y canales'),
        volume: t('Volume', 'Volumen'),
        other: t('Other', 'Otros'),
        mine: t('My Indicators', 'Mis indicadores'),
        examples: t('Examples', 'Ejemplos'),
        onchart: t('On Chart', 'En el gráfico'),
    })[id] ?? id;

const ACRONYMS: Record<string, string> = {
    sma: 'SMA MA simple', ema: 'EMA exponential exponencial', rma: 'RMA SMMA Wilder', 'moving-average': 'MA moving average media móvil WMA HMA VWMA DEMA TEMA ALMA KAMA LSMA',
    'average-true-range': 'ATR', 'commodity-channel-index': 'CCI', 'williams-percent-r': 'Williams %R WPR', 'on-balance-volume': 'OBV',
    'money-flow-index': 'MFI', 'accumulation-distribution': 'A/D AD accumulation acumulación', 'chaikin-money-flow': 'CMF', 'parabolic-sar': 'PSAR SAR',
    'average-directional-index': 'ADX DMI +DI -DI directional direccional', 'ichimoku-cloud': 'Ichimoku cloud nube', vwap: 'VWAP', 'rate-of-change': 'ROC',
    'ultimate-oscillator': 'UO', 'awesome-oscillator': 'AO', 'stochastic-rsi': 'StochRSI Stoch RSI', stochastic: 'Stoch estocástico', trix: 'TRIX',
    'keltner-channels': 'KC Keltner', 'donchian-channels': 'DC Donchian', 'bollinger-bands': 'BB Bollinger', bandwidth: 'BBW Bollinger width',
    'historical-volatility': 'HV', 'standard-deviation': 'StdDev deviation desviación', vpvr: 'VRVP Volume Profile perfil de volumen', 'pivot-points': 'Pivots pivotes',
    momentum: 'MOM', rsi: 'RSI', macd: 'MACD', supertrend: 'SuperTrend', aroon: 'Aroon', 'percent-b': '%B', volume: 'Volume Volumen Vol',
};

const aliases = () => [
    ...['WMA', 'HMA', 'VWMA', 'DEMA', 'TEMA', 'ALMA', 'KAMA', 'LSMA', 'McGinley'].map((ma) => ({
        key: `a:${ma}`,
        type: 'moving-average',
        title: `${ma} · ${t('Moving Average', 'Media móvil')} (${ma})`,
        category: 'ma',
        words: `${ma} media móvil moving average`,
        inputs: { maType: ma } as Record<string, InputValue>,
    })),
    { key: 'a:DMI', type: 'average-directional-index', title: `DMI · ${t('Directional Movement Index (+DI/−DI/ADX)', 'Índice de movimiento direccional (+DI/−DI/ADX)')}`, category: 'trend', words: 'DMI directional movement +DI -DI ADX' },
];

const CATEGORIES = ['fav', 'all', 'ma', 'trend', 'momentum', 'volatility', 'bands', 'volume', 'other', 'mine', 'examples', 'onchart'];

const favorites = (): Set<string> => new Set(load<string[]>('indicatorFavorites', ['n:rsi', 'n:macd', 'n:ema', 'n:bollinger-bands', 'n:volume', 'n:vwap']));

let nativeCache: NativeIndicatorInfo[] | null = null;

async function entries(ctx: WidgetContext): Promise<Entry[]> {
    nativeCache ??= (await ctx.chart.availableNativeIndicators()).filter((n) => n.supported !== false);
    const out: Entry[] = nativeCache.map((n) => ({
        key: `n:${n.type}`,
        kind: 'native',
        type: n.type,
        title: n.title,
        category: CATEGORY_OF[n.type] ?? 'other',
        words: `${n.title} ${n.type.replace(/-/g, ' ')} ${ACRONYMS[n.type] ?? ''}`.toLowerCase(),
    }));
    for (const a of aliases()) out.push({ ...a, kind: 'native', words: `${a.title} ${a.words}`.toLowerCase() });
    for (const s of lib.scripts()) {
        out.push({ key: `s:${s.id}`, kind: 'script', id: s.id, title: s.name, category: s.category, example: !!s.exampleKey, words: `${s.name} ${s.description} ${s.category} ${LANGUAGE_LABEL[s.language]}`.toLowerCase() });
    }
    return out;
}

let open: Dialog | null = null;

export async function openIndicatorPicker(ctx: WidgetContext): Promise<void> {
    if (open) {
        open.show();
        return;
    }
    const all = await entries(ctx);
    let category = 'all';
    let query = '';
    const favs = favorites();

    const search = h('input.oc-input.oc-picker-search', {
        type: 'search',
        placeholder: t('Search indicators: RSI, MACD, Bollinger, WMA, VWAP...', 'Buscar indicador: RSI, MACD, Bollinger, WMA, VWAP…'),
        'aria-label': t('Search indicators', 'Buscar indicadores'),
        'data-testid': 'picker-search',
    });
    const cats = h('div.oc-picker-cats', { role: 'tablist' });
    const list = h('div.oc-picker-list', { 'data-testid': 'picker-list' });
    const body = h('div.oc-picker', {}, search, h('div.oc-picker-main', {}, cats, list));

    const paintCats = (): void => {
        cats.replaceChildren();
        for (const c of CATEGORIES) {
            const count = c === 'onchart' ? ctx.chart.indicators().length : null;
            const label = catLabel(c);
            const b = h('button.oc-picker-cat', { type: 'button', role: 'tab', 'aria-selected': c === category ? 'true' : 'false', 'data-cat': label }, c === 'fav' ? icon('oc-star-fill') : null, h('span', { text: label }), count !== null ? h('span.oc-badge', { text: String(count) }) : null);
            b.onclick = () => {
                category = c;
                paint();
            };
            cats.append(b);
        }
    };

    const visible = (e: Entry): boolean => {
        if (query) return query.split(/\s+/).every((w) => e.words.includes(w) || e.title.toLowerCase().includes(w));
        switch (category) {
            case 'fav':
                return favs.has(e.key);
            case 'all':
                return e.kind === 'native';
            case 'mine':
                return e.kind === 'script' && !e.example;
            case 'examples':
                return e.kind === 'script' && e.example;
            default:
                return e.kind === 'native' && e.category === category;
        }
    };

    const paintOnChart = (): void => {
        const handles = ctx.chart.indicators();
        if (!handles.length) list.append(h('div.oc-empty', { text: t('No indicators on chart.', 'No hay indicadores en el gráfico.') }));
        for (const ind of handles) {
            const title = ind.source ? parseMeta(ind.source).title : ind.title;
            const row = h(
                'div.oc-picker-row.oc-static',
                {},
                h('span.oc-picker-title', { text: title }),
                h('span.oc-muted', { text: ind.nativeType ? t('built-in', 'integrado') : LANGUAGE_LABEL[(ind.language as 'pine') ?? 'pine'] ?? ind.language ?? '' }),
                btn(ind.visible ? t('Hide', 'Ocultar') : t('Show', 'Mostrar'), {
                    icon: ind.visible ? 'oc-eye' : 'oc-eye-off',
                    onClick: () => {
                        ind.setVisible(!ind.visible);
                        ctx.stateChanged();
                        paint();
                    },
                }),
                ind.source
                    ? btn(t('Edit code', 'Editar código'), {
                          icon: 'oc-code',
                          onClick: () => {
                              void editor()?.openIndicator(ind);
                              dlg.hide();
                          },
                      })
                    : null,
                btn(t('Remove from chart', 'Eliminar del gráfico'), {
                    icon: 'oc-trash',
                    onClick: () => {
                        ind.remove();
                        ctx.stateChanged();
                        paint();
                    },
                }),
            );
            list.append(row);
        }
    };

    const paint = (): void => {
        paintCats();
        list.replaceChildren();
        if (!query && category === 'onchart') return paintOnChart();
        const items = all.filter(visible);
        if (!items.length) {
            list.append(h('div.oc-empty', { text: category === 'fav' && !query ? t('Star indicators with ★ to see them here.', 'Marca indicadores con ★ para verlos aquí.') : t('No results.', 'Sin resultados.') }));
            return;
        }
        for (const e of items) {
            const fav = favs.has(e.key);
            const star = btn(fav ? t('Remove from favorites', 'Quitar de favoritos') : t('Add to favorites', 'Agregar a favoritos'), { icon: fav ? 'oc-star-fill' : 'oc-star', cls: 'oc-star' + (fav ? ' on' : '') });
            star.onclick = (ev) => {
                ev.stopPropagation();
                if (favs.has(e.key)) favs.delete(e.key);
                else favs.add(e.key);
                save('indicatorFavorites', [...favs]);
                paint();
            };
            const row = h(
                'div.oc-picker-row',
                { role: 'button', tabindex: 0, 'data-testid': 'picker-row', 'data-key': e.key, title: t('Add to chart', 'Agregar al gráfico') },
                star,
                h('span.oc-picker-title', { text: e.title }),
                h('span.oc-muted', { text: e.kind === 'native' ? catLabel(e.category) : `${e.example ? t('Example', 'Ejemplo') : t('My indicator', 'Mi indicador')} · ${e.category}` }),
            );
            const add = async (): Promise<void> => {
                if (e.kind === 'native') {
                    ctx.addNativeIndicator(e.type, { inputs: e.inputs, presetDefault: true });
                    ctx.toast(`${t('Added', 'Agregado')}: ${e.title}`, 'success');
                } else {
                    await addLibraryScript(ctx, e.id);
                }
                paintCats();
            };
            row.onclick = () => void add();
            row.onkeydown = (ev) => {
                if (ev.key === 'Enter') void add();
            };
            list.append(row);
        }
    };

    search.addEventListener('input', () => {
        query = search.value.trim().toLowerCase();
        paint();
    });

    const dlg: Dialog = new Dialog({
        title: t('Indicators', 'Indicadores'),
        content: body,
        host: ctx.host,
        className: 'oc-picker-dialog',
        closeOnBackdrop: true,
        onOpenChange: (o) => {
            if (!o) {
                open = null;
                setTimeout(() => dlg.destroy(), 300);
            }
        },
    });
    open = dlg;
    paint();
    dlg.show();
    setTimeout(() => search.focus(), 60);
    const off = lib.libraryChanged.on(() => {
        off();
        open?.hide();
    });
}

export function registerIndicatorPicker(): void {
    registerWidgetAction({
        id: 'indicators',
        target: 'topbar',
        align: 'left',
        icon: 'oc-indicators',
        label: t('Indicators', 'Indicadores'),
        run: (ctx) => void openIndicatorPicker(ctx),
    });
}
