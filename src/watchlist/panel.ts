import { registerSidePanel, type WidgetContext } from '@luxalgo/vela/plugin';
import { dateLocale, t } from '../app/i18n';
import { btn, confirmDialog, h, icon, promptDialog } from '../app/ui';
import { demand, normalizeSymbol, parseSymbol, quoteChanged, quotes, sourceChanged, sourceStates, type Quote } from '../market/feed';
import * as store from '../watchlist/store';

const STALE_MS = 90_000;

export function formatPrice(p: number): string {
    const abs = Math.abs(p);
    const digits = abs >= 1000 ? 2 : abs >= 1 ? 4 : abs >= 0.01 ? 6 : 8;
    return p.toLocaleString(dateLocale(), { minimumFractionDigits: abs >= 1000 ? 2 : Math.min(2, digits), maximumFractionDigits: digits });
}

export function symbolParts(symbol: string): { name: string; venue: string } {
    const p = parseSymbol(symbol);
    const ticker = symbol.slice(symbol.indexOf(':') + 1);
    const label = store.labelOf(symbol);
    if (!p) return { name: ticker, venue: '' };
    switch (p.source) {
        case 'binance':
            return { name: ticker, venue: 'Binance' };
        case 'binance-futures':
            return { name: ticker.replace(/\.P$/i, ''), venue: 'Binance Perp' };
        case 'coinbase':
            return { name: ticker, venue: 'Coinbase' };
        default:
            return p.dex ? { name: label ?? ticker.split(':')[1] ?? ticker, venue: `Hyperliquid HIP-3 · ${ticker}` } : { name: ticker, venue: 'Hyperliquid Perp' };
    }
}

interface Suggestion {
    symbol: string;
    text: string;
}

let index: Suggestion[] | null = null;
function symbolIndex(ctx: WidgetContext): Suggestion[] {
    if (index && index.length) return index;
    const out: Suggestion[] = [];
    for (const [provider, prefix] of [['binance', 'BINANCE'], ['coinbase', 'COINBASE'], ['hyperliquid', 'HYPERLIQUID']] as const) {
        for (const d of ctx.chart.data.symbols(provider)) out.push({ symbol: `${prefix}:${d.ticker}`, text: `${d.ticker} ${d.description ?? ''} ${prefix}`.toLowerCase() });
    }
    index = out;
    return out;
}

export function registerWatchlistPanel(): void {
    const sync = (): void => demand('watchlist', store.allSymbols());
    store.watchChanged.on(sync);
    sync();

    registerSidePanel({
        id: 'oc.watchlist',
        title: t('Watchlist', 'Lista de seguimiento'),
        icon: 'oc-watchlist',
        order: 10,
        width: 320,
        resizable: true,
        minWidth: 260,
        maxWidth: 560,
        mount(ctx, body, header) {
            body.classList.add('oc-panel', 'oc-watch');
            const listSel = h('select.oc-select.oc-panel-head-select', { 'aria-label': t('List', 'Lista'), 'data-testid': 'watch-list-select' });
            listSel.addEventListener('change', () => store.setActive(listSel.value));
            header.slot.append(listSel);

            const addInput = h('input.oc-input', { type: 'search', placeholder: t('Add symbol (BTC, ETH, GOLD...)', 'Agregar símbolo (BTC, ETH, GOLD…)'), 'aria-label': t('Add symbol', 'Agregar símbolo'), 'data-testid': 'watch-add' });
            const suggest = h('div.oc-suggest', { role: 'listbox' });
            const sortSel = h('select.oc-select', { 'aria-label': t('Sort', 'Ordenar') });
            for (const [v, lbl] of [
                ['manual', t('Manual order', 'Orden manual')],
                ['name', t('Name', 'Nombre')],
                ['change', t('% Change', '% cambio')],
                ['price', t('Price', 'Precio')],
            ] as const) {
                sortSel.append(h('option', { value: v, text: lbl }));
            }
            sortSel.addEventListener('change', () => store.setSort(sortSel.value as store.SortMode));

            const tools = h(
                'div.oc-panel-tools',
                {},
                h('div.oc-row.oc-suggest-wrap', {}, addInput, suggest),
                h(
                    'div.oc-row',
                    {},
                    sortSel,
                    btn(t('New list', 'Nueva lista'), {
                        icon: 'oc-plus',
                        onClick: async () => {
                            const name = await promptDialog(ctx.host, t('New list', 'Nueva lista'), t('List name', 'Nombre de la lista'), t('My list', 'Mi lista'));
                            if (name) store.createList(name);
                        },
                    }),
                    btn(t('Rename list', 'Renombrar lista'), {
                        icon: 'oc-edit',
                        onClick: async () => {
                            const name = await promptDialog(ctx.host, t('Rename list', 'Renombrar lista'), t('Name', 'Nombre'), store.activeList().name);
                            if (name) store.renameList(store.activeList().id, name);
                        },
                    }),
                    btn(t('Delete list', 'Eliminar lista'), {
                        icon: 'oc-trash',
                        onClick: async () => {
                            if (store.lists().length <= 1) return ctx.toast(t('At least one list must remain', 'Debe quedar al menos una lista'), 'info');
                            if (await confirmDialog(ctx.host, t('Delete list', 'Eliminar lista'), t(`Delete list "${store.activeList().name}"?`, `¿Eliminar la lista «${store.activeList().name}»?`), t('Delete', 'Eliminar'), true)) {
                                store.deleteList(store.activeList().id);
                            }
                        },
                    }),
                ),
            );
            const head = h('div.oc-watch-head', {}, h('span', { text: t('Symbol', 'Símbolo') }), h('span', { text: t('Last', 'Último') }), h('span', { text: '24h' }));
            const rows = h('div.oc-list.oc-watch-rows', { 'data-testid': 'watch-rows' });
            const foot = h('div.oc-watch-foot');
            body.append(tools, head, rows, foot);

            const rowEls = new Map<string, { price: HTMLElement; chg: HTMLElement; dot: HTMLElement }>();

            const pickSuggestion = (symbol: string): void => {
                if (store.addSymbol(symbol)) ctx.toast(`${t('Added', 'Agregado')} ${symbol}`, 'success');
                addInput.value = '';
                suggest.replaceChildren();
            };
            addInput.addEventListener('input', () => {
                const q = addInput.value.trim().toLowerCase();
                suggest.replaceChildren();
                if (q.length < 2) return;
                const found = symbolIndex(ctx)
                    .filter((s) => s.text.includes(q))
                    .sort((a, b) => Number(!a.text.startsWith(q)) - Number(!b.text.startsWith(q)) || a.text.length - b.text.length)
                    .slice(0, 30);
                for (const s of found) {
                    const parts = symbolParts(s.symbol);
                    const item = h('button.oc-suggest-item', { type: 'button', role: 'option' }, h('b', { text: parts.name }), h('span.oc-muted', { text: parts.venue }));
                    item.onclick = () => pickSuggestion(s.symbol);
                    suggest.append(item);
                }
            });
            addInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    const first = suggest.querySelector<HTMLButtonElement>('.oc-suggest-item');
                    if (first) first.click();
                    else if (/^[A-Za-z]+:.+/.test(addInput.value.trim())) pickSuggestion(normalizeSymbol(addInput.value));
                } else if (e.key === 'Escape') suggest.replaceChildren();
            });

            const paintQuote = (sym: string, q: Quote | undefined): void => {
                const el = rowEls.get(sym);
                if (!el) return;
                if (!q) {
                    el.price.textContent = '—';
                    el.chg.textContent = '';
                    el.dot.className = 'oc-dot';
                    el.dot.title = t('No data yet', 'Sin datos todavía');
                    return;
                }
                const prev = Number(el.price.dataset.v);
                el.price.textContent = formatPrice(q.price);
                el.price.dataset.v = String(q.price);
                if (Number.isFinite(prev) && prev !== q.price) {
                    el.price.classList.remove('tick-up', 'tick-down');
                    void el.price.offsetWidth;
                    el.price.classList.add(q.price > prev ? 'tick-up' : 'tick-down');
                }
                el.chg.textContent = q.changePct === null ? '' : `${q.changePct >= 0 ? '+' : ''}${q.changePct.toLocaleString(dateLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;
                el.chg.className = 'oc-chg ' + (q.changePct === null ? '' : q.changePct >= 0 ? 'up' : 'down');
                const stale = Date.now() - q.time > STALE_MS;
                el.dot.className = 'oc-dot ' + (stale ? 'stale' : 'live');
                el.dot.title = stale ? t('Delayed (no recent update)', 'Dato retrasado (sin actualización reciente)') : t('Live', 'En vivo');
            };

            const paint = (): void => {
                listSel.replaceChildren(...store.lists().map((l) => h('option', { value: l.id, text: `${l.name} (${l.symbols.length})`, selected: l.id === store.activeList().id })));
                sortSel.value = store.sortMode();
                const favs = store.favorites();
                const list = store.activeList();
                const symbols = [...list.symbols];
                const mode = store.sortMode();
                if (mode !== 'manual') {
                    symbols.sort((a, b) => {
                        if (mode === 'name') return symbolParts(a).name.localeCompare(symbolParts(b).name);
                        const qa = quotes.get(a);
                        const qb = quotes.get(b);
                        if (mode === 'change') return (qb?.changePct ?? -Infinity) - (qa?.changePct ?? -Infinity);
                        return (qb?.price ?? -Infinity) - (qa?.price ?? -Infinity);
                    });
                }
                rowEls.clear();
                rows.replaceChildren();
                const current = normalizeSymbol(ctx.symbol);
                if (!symbols.length) rows.append(h('div.oc-empty', { text: t('Empty list. Add symbols using the search box.', 'Lista vacía. Agrega símbolos con el buscador.') }));
                for (const sym of symbols) {
                    const parts = symbolParts(sym);
                    const price = h('span.oc-price', { text: '—' });
                    const chg = h('span.oc-chg');
                    const dot = h('span.oc-dot');
                    const fav = favs.has(sym);
                    const star = btn(fav ? t('Remove favorite', 'Quitar de favoritos') : t('Favorite', 'Favorito'), { icon: fav ? 'oc-star-fill' : 'oc-star', cls: 'oc-star' + (fav ? ' on' : '') });
                    star.onclick = (e) => {
                        e.stopPropagation();
                        store.toggleFavorite(sym);
                    };
                    const actions = h(
                        'span.oc-row-actions',
                        {},
                        mode === 'manual' ? btn(t('Move up', 'Subir'), { text: '↑', onClick: (e) => (e.stopPropagation(), store.moveSymbol(sym, -1)) }) : null,
                        mode === 'manual' ? btn(t('Move down', 'Bajar'), { text: '↓', onClick: (e) => (e.stopPropagation(), store.moveSymbol(sym, 1)) }) : null,
                        btn(t('Remove from list', 'Quitar de la lista'), { icon: 'oc-trash', onClick: (e) => (e.stopPropagation(), store.removeSymbol(sym)) }),
                    );
                    const row = h(
                        'div.oc-watch-row',
                        { role: 'button', tabindex: 0, 'data-testid': 'watch-row', 'data-symbol': sym, title: t(`Open ${sym} on chart`, `Abrir ${sym} en el gráfico`) },
                        h('span.oc-watch-sym', {}, star, dot, h('span.oc-watch-name', {}, h('b', { text: parts.name }), h('small', { text: parts.venue }))),
                        price,
                        chg,
                        actions,
                    );
                    if (normalizeSymbol(sym) === current) row.classList.add('active');
                    row.onclick = () => ctx.setSymbol(sym);
                    row.onkeydown = (e) => {
                        if (e.key === 'Enter') ctx.setSymbol(sym);
                    };
                    rows.append(row);
                    rowEls.set(sym, { price, chg, dot });
                    paintQuote(sym, quotes.get(sym));
                }
                paintFoot();
            };

            const paintFoot = (): void => {
                const st = sourceStates();
                const label: Record<string, string> = { live: t('live', 'en vivo'), connecting: t('connecting', 'conectando'), error: t('reconnecting', 'reconectando'), idle: t('idle', 'inactivo') };
                foot.replaceChildren(
                    h(
                        'div.oc-sources',
                        {},
                        ...(['binance', 'binance-futures', 'coinbase', 'hyperliquid'] as const).map((id) =>
                            h(`span.oc-src.${st[id]}`, { title: `${id}: ${label[st[id]]}` }, h('span.oc-dot'), h('span', { text: { binance: 'Binance', 'binance-futures': 'Binance Perp', coinbase: 'Coinbase', hyperliquid: 'Hyperliquid' }[id] })),
                        ),
                    ),
                );
                if (store.activeList().symbols.some((s) => s.startsWith('HYPERLIQUID:xyz:'))) {
                    foot.append(
                        h(
                            'div.oc-note',
                            {},
                            icon('oc-alert'),
                            h('span', {
                                text: t(
                                    'HIP-3: Hyperliquid perpetual contracts tracking the underlying asset; not official index, stock or commodity quotes.',
                                    'HIP-3: contratos perpetuos de Hyperliquid que siguen al activo; no son la cotización oficial del índice, acción o materia prima.',
                                ),
                            }),
                        ),
                    );
                }
            };

            const offQuote = quoteChanged.on((q) => paintQuote(q.symbol, q));
            const offWatch = store.watchChanged.on(paint);
            const offSrc = sourceChanged.on(paintFoot);
            const staleTimer = window.setInterval(() => {
                for (const sym of rowEls.keys()) paintQuote(sym, quotes.get(sym));
            }, 15_000);
            let offMarket: (() => void) | null = null;
            paint();
            return {
                onChart(chart) {
                    offMarket?.();
                    offMarket = chart.on('market:changed', () => paint());
                    paint();
                },
                onOpen: paint,
                destroy() {
                    offQuote();
                    offWatch();
                    offSrc();
                    offMarket?.();
                    window.clearInterval(staleTimer);
                },
            };
        },
    });
}
