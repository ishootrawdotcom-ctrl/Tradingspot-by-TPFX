import { registerSidePanel, registerWidgetAction, type WidgetContext } from '@luxalgo/vela/plugin';
import { t } from '../app/i18n';
import { Emitter, load, save, uid } from '../app/storage';
import { btn, fmtDate, h, icon } from '../app/ui';
import { demand, normalizeSymbol, quoteChanged, quotes } from '../market/feed';
import { formatPrice, symbolParts } from '../watchlist/panel';

export type Condition = 'cross' | 'crossUp' | 'crossDown' | 'above' | 'below';
const conditionLabel = (c: Condition): string =>
    ({
        cross: t('Crossing', 'Cruza'),
        crossUp: t('Crossing Up', 'Cruza hacia arriba'),
        crossDown: t('Crossing Down', 'Cruza hacia abajo'),
        above: t('Greater Than', 'Mayor que'),
        below: t('Less Than', 'Menor que'),
    })[c];

export interface PriceAlert {
    id: string;
    symbol: string;
    condition: Condition;
    level: number;
    once: boolean;
    active: boolean;
    createdAt: number;
    triggeredAt?: number;
    note?: string;
}

interface LogEntry {
    time: number;
    text: string;
}

const alertsChanged = new Emitter<void>();
let alerts: PriceAlert[] = load<PriceAlert[]>('alerts', []).filter((a) => a && typeof a.level === 'number' && typeof a.symbol === 'string');
let logEntries: LogEntry[] = load<LogEntry[]>('alertLog', []);
const lastPrice = new Map<string, number>();
const armed = new Map<string, boolean>();

function commit(): void {
    save('alerts', alerts);
    demand('alerts', alerts.filter((a) => a.active).map((a) => a.symbol));
    alertsChanged.emit();
}

export const exportAlerts = (): PriceAlert[] => alerts.map((a) => ({ ...a }));
export function importAlerts(raw: unknown): number {
    if (!Array.isArray(raw)) return 0;
    alerts = raw.filter((a: PriceAlert) => a && typeof a.level === 'number' && typeof a.symbol === 'string');
    commit();
    return alerts.length;
}

export function createAlert(symbol: string, condition: Condition, level: number, once = true, note?: string): PriceAlert {
    const a: PriceAlert = { id: uid('a'), symbol: normalizeSymbol(symbol), condition, level, once, active: true, createdAt: Date.now(), note };
    alerts.unshift(a);
    commit();
    void ensurePermission();
    return a;
}

async function ensurePermission(): Promise<void> {
    if ('Notification' in window && Notification.permission === 'default') {
        try {
            await Notification.requestPermission();
        } catch {
            /* user dismissed */
        }
    }
}

let audio: AudioContext | null = null;
function beep(): void {
    try {
        audio ??= new AudioContext();
        const o = audio.createOscillator();
        const g = audio.createGain();
        o.type = 'sine';
        o.frequency.value = 880;
        g.gain.setValueAtTime(0.0001, audio.currentTime);
        g.gain.exponentialRampToValueAtTime(0.2, audio.currentTime + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.5);
        o.connect(g).connect(audio.destination);
        o.start();
        o.stop(audio.currentTime + 0.55);
    } catch {
        /* audio not available */
    }
}

let toastFn: ((m: string, k?: 'info' | 'success' | 'error') => void) | null = null;

function notify(title: string, body: string): void {
    logEntries.unshift({ time: Date.now(), text: `${title} — ${body}` });
    logEntries = logEntries.slice(0, 100);
    save('alertLog', logEntries);
    alertsChanged.emit();
    toastFn?.(`🔔 ${title}: ${body}`, 'info');
    beep();
    if ('Notification' in window && Notification.permission === 'granted') {
        try {
            new Notification(title, { body, tag: `oc-${title}`, silent: false });
        } catch {
            /* ignore */
        }
    }
}

function evaluate(symbol: string, price: number): void {
    for (const a of alerts) {
        if (!a.active || a.symbol !== symbol) continue;
        const prev = lastPrice.get(a.id);
        lastPrice.set(a.id, price);
        let hit = false;
        switch (a.condition) {
            case 'crossUp':
                hit = prev !== undefined && prev < a.level && price >= a.level;
                break;
            case 'crossDown':
                hit = prev !== undefined && prev > a.level && price <= a.level;
                break;
            case 'cross':
                hit = prev !== undefined && ((prev < a.level && price >= a.level) || (prev > a.level && price <= a.level));
                break;
            case 'above':
            case 'below': {
                const cond = a.condition === 'above' ? price > a.level : price < a.level;
                const wasArmed = armed.get(a.id) ?? true;
                hit = cond && wasArmed;
                armed.set(a.id, !cond);
                break;
            }
        }
        if (!hit) continue;
        a.triggeredAt = Date.now();
        if (a.once) a.active = false;
        const parts = symbolParts(a.symbol);
        notify(`${parts.name} ${conditionLabel(a.condition).toLowerCase()} ${formatPrice(a.level)}`, `${t('Price', 'Precio')}: ${formatPrice(price)}${a.note ? ` · ${a.note}` : ''}`);
        commit();
    }
}

export function registerAlerts(): void {
    quoteChanged.on((q) => evaluate(q.symbol, q.price));
    commit();

    registerWidgetAction({
        id: 'oc.alert-here',
        target: 'context:body',
        icon: 'oc-alert',
        label: t('Create price alert here', 'Crear alerta de precio aquí'),
        order: -50,
        when: (ctx) => ctx.pointer?.paneKind === 'price' && typeof ctx.pointer.price === 'number',
        run: (ctx) => {
            const price = ctx.pointer?.price;
            if (typeof price !== 'number') return;
            const sym = normalizeSymbol(ctx.symbol);
            const level = Number(price.toPrecision(8));
            createAlert(sym, 'cross', level, true);
            ctx.toast(t(`Alert created: ${symbolParts(sym).name} crossing ${formatPrice(level)}`, `Alerta creada: ${symbolParts(sym).name} cruza ${formatPrice(level)}`), 'success');
        },
    });

    registerSidePanel({
        id: 'oc.alerts',
        title: t('Price Alerts', 'Alertas de precio'),
        icon: 'oc-alert',
        order: 20,
        width: 330,
        resizable: true,
        minWidth: 280,
        maxWidth: 560,
        mount(ctx, body) {
            toastFn = (m, k) => ctx.toast(m, k);
            body.classList.add('oc-panel');
            let offIndicatorAlerts: (() => void) | null = null;

            const symInput = h('input.oc-input', { type: 'text', 'aria-label': t('Symbol', 'Símbolo'), 'data-testid': 'alert-symbol' });
            const condSel = h('select.oc-select', { 'aria-label': t('Condition', 'Condición'), 'data-testid': 'alert-condition' });
            for (const k of ['cross', 'crossUp', 'crossDown', 'above', 'below'] as Condition[]) {
                condSel.append(h('option', { value: k, text: conditionLabel(k) }));
            }
            const levelInput = h('input.oc-input', { type: 'number', step: 'any', 'aria-label': t('Price', 'Precio'), 'data-testid': 'alert-level' });
            const freqSel = h(
                'select.oc-select',
                { 'aria-label': t('Frequency', 'Frecuencia') },
                h('option', { value: 'once', text: t('Only once', 'Solo una vez') }),
                h('option', { value: 'repeat', text: t('Every time', 'Cada vez') }),
            );
            const noteInput = h('input.oc-input', { type: 'text', placeholder: t('Note (optional)', 'Nota (opcional)'), 'aria-label': t('Note', 'Nota') });
            const indToggle = h('input', { type: 'checkbox', 'aria-label': t('Notify indicator alerts', 'Notificar alertas de indicadores') });
            indToggle.checked = load<boolean>('notifyIndicatorAlerts', true);
            indToggle.addEventListener('change', () => save('notifyIndicatorAlerts', indToggle.checked));

            const fill = (): void => {
                symInput.value = normalizeSymbol(ctx.symbol);
                const q = quotes.get(symInput.value);
                if (q && !levelInput.value) levelInput.value = String(Number(q.price.toPrecision(8)));
            };
            const create = btn(t('Create alert', 'Crear alerta'), {
                icon: 'oc-plus',
                text: t('Create alert', 'Crear alerta'),
                cls: 'oc-btn-primary',
                testid: 'alert-create',
                onClick: () => {
                    const level = Number(levelInput.value);
                    const sym = symInput.value.trim();
                    if (!/^[A-Za-z]+:.+/.test(sym)) return ctx.toast(t('Invalid symbol (use PROVIDER:TICKER)', 'Símbolo inválido (formato PROVEEDOR:TICKER)'), 'error');
                    if (!Number.isFinite(level) || level <= 0) return ctx.toast(t('Invalid price', 'Precio inválido'), 'error');
                    createAlert(sym, condSel.value as Condition, level, freqSel.value === 'once', noteInput.value.trim() || undefined);
                    levelInput.value = '';
                    noteInput.value = '';
                    ctx.toast(t('Alert created', 'Alerta creada'), 'success');
                },
            });
            const permBtn = btn(t('Allow system notifications', 'Permitir notificaciones del sistema'), {
                text: t('Allow notifications', 'Permitir notificaciones'),
                onClick: () => void ensurePermission().then(paint),
            });

            const form = h(
                'div.oc-panel-tools',
                {},
                h('label.oc-field', {}, h('span', { text: t('Symbol', 'Símbolo') }), symInput),
                h('div.oc-row', {}, condSel, levelInput),
                h('div.oc-row', {}, freqSel, noteInput),
                h(
                    'div.oc-row',
                    {},
                    create,
                    btn(t('Use chart symbol and price', 'Usar símbolo y precio del gráfico'), {
                        text: t('From chart', 'Del gráfico'),
                        onClick: () => {
                            levelInput.value = '';
                            fill();
                        },
                    }),
                ),
            );
            const list = h('div.oc-list', { 'data-testid': 'alert-list' });
            const logEl = h('div.oc-alert-log');
            const info = h(
                'div.oc-note',
                {},
                icon('oc-alert'),
                h('span', {
                    text: t(
                        'Alerts are evaluated in this browser: they only work while Tradingspot by TPFX is open. You can also right-click on the chart to set an alert.',
                        'Las alertas se evalúan en este navegador: solo funcionan mientras Tradingspot by TPFX esté abierto. También puedes crear una alerta con clic derecho sobre el gráfico.',
                    ),
                }),
            );
            const indRow = h('label.oc-check', {}, indToggle, h('span', { text: t('Also notify indicator alerts (alertcondition / alert)', 'Notificar también las alertas de los indicadores (alertcondition / alert)') }));
            body.append(form, info, h('h4.oc-sub', { text: t('Alerts', 'Alertas') }), list, indRow, h('h4.oc-sub', { text: t('History', 'Historial') }), logEl, h('div.oc-row', {}, permBtn));

            function paint(): void {
                permBtn.style.display = 'Notification' in window && Notification.permission !== 'granted' ? '' : 'none';
                list.replaceChildren();
                if (!alerts.length) list.append(h('div.oc-empty', { text: t('No alerts yet.', 'No hay alertas.') }));
                for (const a of alerts) {
                    const parts = symbolParts(a.symbol);
                    const q = quotes.get(a.symbol);
                    const row = h(
                        `div.oc-alert-row${a.active ? '' : '.off'}`,
                        { 'data-testid': 'alert-row' },
                        h('div', {}, h('b', { text: parts.name }), h('span.oc-muted', { text: ` ${parts.venue}` })),
                        h('div', { text: `${conditionLabel(a.condition)} ${formatPrice(a.level)} · ${a.once ? t('once', 'una vez') : t('every time', 'cada vez')}${a.note ? ` · ${a.note}` : ''}` }),
                        h('div.oc-muted', {
                            text: `${a.active ? t('Active', 'Activa') : t('Inactive', 'Inactiva')}${q ? ` · ${t('last', 'último')} ${formatPrice(q.price)}` : ''}${a.triggeredAt ? ` · ${t('triggered', 'disparada')} ${fmtDate(a.triggeredAt)}` : ''}`,
                        }),
                        h(
                            'div.oc-row-actions.show',
                            {},
                            btn(a.active ? t('Pause', 'Pausar') : t('Resume', 'Reactivar'), {
                                text: a.active ? t('Pause', 'Pausar') : t('Resume', 'Reactivar'),
                                onClick: () => {
                                    a.active = !a.active;
                                    lastPrice.delete(a.id);
                                    armed.delete(a.id);
                                    commit();
                                },
                            }),
                            btn(t('Open on chart', 'Abrir en el gráfico'), { text: t('View', 'Ver'), onClick: () => ctx.setSymbol(a.symbol) }),
                            btn(t('Delete alert', 'Eliminar alerta'), {
                                icon: 'oc-trash',
                                onClick: () => {
                                    alerts = alerts.filter((x) => x.id !== a.id);
                                    commit();
                                },
                            }),
                        ),
                    );
                    list.append(row);
                }
                logEl.replaceChildren(
                    ...(logEntries.length
                        ? logEntries.slice(0, 30).map((l) => h('div.oc-log', {}, h('span.oc-log-time', { text: fmtDate(l.time) }), h('span', { text: l.text })))
                        : [h('div.oc-empty', { text: t('No triggered alerts.', 'Sin alertas disparadas.') })]),
                );
            }

            const off = alertsChanged.on(paint);
            fill();
            paint();
            return {
                onChart(chart) {
                    offIndicatorAlerts?.();
                    offIndicatorAlerts = chart.on('alert', (al) => {
                        if (!load<boolean>('notifyIndicatorAlerts', true)) return;
                        notify(`${al.indicator ?? t('Indicator', 'Indicador')}: ${al.title ?? t('alert', 'alerta')}`, al.message);
                    });
                    fill();
                },
                onOpen() {
                    fill();
                    paint();
                },
                destroy() {
                    off();
                    offIndicatorAlerts?.();
                },
            };
        },
    });
}

export function bindAlertToasts(ctx: WidgetContext): void {
    toastFn = (m, k) => ctx.toast(m, k);
}
