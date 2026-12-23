import type { Vela } from '@luxalgo/vela';
import { registerWidgetAction, registerWidgetAttachment, type WidgetContext } from '@luxalgo/vela/plugin';
import { normalizeSymbol, publishFromChart } from '../market/feed';
import { isMacroProvider } from '../market/macro';
import { t } from './i18n';

const providerLabel = (p: string | undefined): string => {
    const map: Record<string, string> = {
        binance: 'Binance',
        coinbase: 'Coinbase',
        hyperliquid: 'Hyperliquid',
        economics: t('Macro data', 'Datos macro'),
        fx: t('Forex', 'Divisas'),
        fx_idc: t('Forex', 'Divisas'),
    };
    return map[p ?? ''] ?? p ?? '—';
};
const STALE_MS = 90_000;

type Level = 'live' | 'delayed' | 'offline' | 'connecting';

function render(btnEl: HTMLElement, level: Level, text: string, title: string): void {
    let dot = btnEl.querySelector<HTMLElement>('.oc-status-dot');
    let label = btnEl.querySelector<HTMLElement>('.oc-status-text');
    if (!dot || !label) {
        btnEl.replaceChildren();
        dot = document.createElement('span');
        dot.className = 'oc-status-dot';
        label = document.createElement('span');
        label.className = 'oc-status-text';
        btnEl.append(dot, label);
    }
    btnEl.dataset.level = level;
    btnEl.classList.add('oc-status');
    if (label.textContent !== text) label.textContent = text;
    btnEl.title = title;
    btnEl.setAttribute('aria-label', `${t('Connection status', 'Estado de conexión')}: ${text}`);
}

export function registerStatus(): void {
    registerWidgetAction({
        id: 'oc.status',
        target: 'topbar',
        label: t('Connection status', 'Estado de conexión'),
        order: -100,
        run: (ctx) => {
            const m = ctx.chart.market;
            ctx.toast(`${providerLabel(m.provider)} · ${m.symbol ?? ''} · ${navigator.onLine ? t('network online', 'red disponible') : t('offline', 'sin red')}`, 'info');
        },
    });

    registerWidgetAttachment({
        id: 'oc.status',
        mount(ctx: WidgetContext) {
            let chart: Vela | null = null;
            let offs: Array<() => void> = [];
            let lastBar = 0;
            let loading = true;

            const bind = (): void => {
                if (chart === ctx.chart) return;
                for (const off of offs) off();
                chart = ctx.chart;
                lastBar = 0;
                loading = true;
                offs = [
                    chart.on('bar', (b) => {
                        lastBar = Date.now();
                        loading = false;
                        publishFromChart(normalizeSymbol(ctx.symbol), b.close);
                    }),
                    chart.on('load:start', () => {
                        loading = true;
                    }),
                    chart.on('load:end', () => {
                        loading = false;
                        lastBar = Date.now();
                    }),
                    chart.on('market:changed', () => {
                        lastBar = 0;
                    }),
                    chart.on('data:unavailable', (e) => {
                        const why =
                            e.reason === 'timeframe'
                                ? t(`timeframe not available for ${e.symbol}${e.finest ? ` (finest: ${e.finest})` : ''}`, `la temporalidad no está disponible para ${e.symbol}${e.finest ? ` (mínima: ${e.finest})` : ''}`)
                                : t(`no data for ${e.symbol} (${e.reason})`, `no hay datos para ${e.symbol} (${e.reason})`);
                        ctx.toast(`${t('Data unavailable', 'Datos no disponibles')}: ${why}`, 'error');
                    }),
                    chart.on('data:unresolved', (e) => ctx.toast(t(`No provider recognizes "${e.symbol}"`, `Ningún proveedor reconoce «${e.symbol}»`), 'error')),
                ];
            };

            const tick = (): void => {
                bind();
                const el = ctx.host.querySelector<HTMLElement>('[data-action-id="oc.status"]');
                if (!el || !chart) return;
                const m = chart.market;
                const provider = providerLabel(m.provider);
                let level: Level;
                let text: string;
                if (!navigator.onLine || m.offline) {
                    level = 'offline';
                    text = t('Offline', 'Sin conexión');
                } else if (loading && !lastBar) {
                    level = 'connecting';
                    text = t('Connecting...', 'Conectando…');
                } else if (isMacroProvider(m.provider)) {
                    render(
                        el,
                        'live',
                        `${provider} · ${t('Official', 'Oficial')}`,
                        t(
                            `Provider: ${provider}\nSymbol: ${m.symbol ?? '—'}\nOfficial data (central banks, IMF, OECD) fetched by the local server, no keys.\nUpdated every 6 to 12 hours.`,
                            `Proveedor: ${provider}\nSímbolo: ${m.symbol ?? '—'}\nDatos oficiales (bancos centrales, FMI, OCDE) descargados por el servidor local, sin claves.\nSe actualizan cada 6 a 12 horas.`,
                        ),
                    );
                    return;
                } else if (lastBar && Date.now() - lastBar > STALE_MS) {
                    level = 'delayed';
                    text = t('Delayed', 'Retrasado');
                } else {
                    level = 'live';
                    text = t('Live', 'En vivo');
                }
                const ago = lastBar ? `${Math.round((Date.now() - lastBar) / 1000)}s` : '—';
                render(
                    el,
                    level,
                    `${provider} · ${text}`,
                    t(
                        `Provider: ${provider}\nSymbol: ${m.symbol ?? '—'}\nLast update: ${ago} ago\nReal-time data via public API (no keys).`,
                        `Proveedor: ${provider}\nSímbolo: ${m.symbol ?? '—'}\nÚltima actualización: hace ${ago}\nDatos en tiempo real vía API pública (sin claves).`,
                    ),
                );
            };
            const timer = window.setInterval(tick, 1000);
            window.addEventListener('online', tick);
            window.addEventListener('offline', tick);
            tick();
            return () => {
                window.clearInterval(timer);
                window.removeEventListener('online', tick);
                window.removeEventListener('offline', tick);
                for (const off of offs) off();
            };
        },
    });
}
