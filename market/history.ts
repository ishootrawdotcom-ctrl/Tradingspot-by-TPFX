import type { Vela } from '@luxalgo/vela';
import { registerWidgetAttachment, type WidgetContext } from '@luxalgo/vela/plugin';
import { dateLocale, t } from '../app/i18n';

const MAX_BARS = 20_000;

export function registerHistoryAutoload(): void {
    registerWidgetAttachment({
        id: 'oc.history',
        mount(ctx: WidgetContext) {
            let chart: Vela | null = null;
            let offs: Array<() => void> = [];
            let oldest: number | null = null;
            let reason: 'depth' | 'genesis' | 'aborted' | null = null;
            let busy = false;
            let timer = 0;

            const check = (range: { from: number; to: number }): void => {
                if (!chart || busy || oldest === null || reason !== 'depth' || range.from > oldest) return;
                const depth = chart.market.bars ?? 0;
                if (!depth || depth >= MAX_BARS) return;
                const next = Math.min(MAX_BARS, depth * 2);
                busy = true;
                ctx.toast(t(`Loading more history (${next.toLocaleString(dateLocale())} bars)...`, `Cargando más historial (${next.toLocaleString(dateLocale())} velas)…`), 'info');
                void chart
                    .setMarket({ bars: next, visibleRange: { from: range.from, to: range.to } })
                    .catch(() => undefined)
                    .finally(() => {
                        busy = false;
                    });
            };

            const bind = (): void => {
                if (chart === ctx.chart) return;
                for (const off of offs) off();
                chart = ctx.chart;
                oldest = null;
                reason = null;
                busy = false;
                offs = [
                    chart.on('load:start', () => {
                        reason = null;
                    }),
                    chart.on('history:complete', (e) => {
                        oldest = e.oldestTime;
                        reason = e.reason;
                    }),
                    chart.on('viewport:changed', (r) => {
                        window.clearTimeout(timer);
                        timer = window.setTimeout(() => check(r), 350);
                    }),
                ];
            };

            const rebind = window.setInterval(bind, 1000);
            bind();
            return () => {
                window.clearInterval(rebind);
                window.clearTimeout(timer);
                for (const off of offs) off();
            };
        },
    });
}
