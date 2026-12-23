import { registerWidgetAction, registerWidgetAttachment, type WidgetContext } from '@luxalgo/vela/plugin';
import { workspace } from '../app/app';
import { dateLocale, t } from '../app/i18n';
import { btn, h } from '../app/ui';

const SPEEDS: Array<[string, number]> = [
    ['0.5×', 2000],
    ['1×', 1000],
    ['2×', 500],
    ['4×', 250],
    ['10×', 100],
];

class ReplayStrip {
    readonly root: HTMLElement;
    private undock: ReturnType<WidgetContext['dockStrip']> | null = null;
    private readonly status: HTMLElement;
    private readonly playBtn: HTMLButtonElement;
    private readonly speedSel: HTMLSelectElement;
    private readonly dateInput: HTMLInputElement;
    private picking: (() => void) | null = null;
    private offs: Array<() => void> = [];

    constructor(private readonly ctx: WidgetContext) {
        this.status = h('span.oc-replay-status', { text: t('Pick a starting bar.', 'Elige el punto de inicio.'), 'data-testid': 'replay-status' });
        this.dateInput = h('input.oc-input', { type: 'datetime-local', 'aria-label': t('Start date', 'Fecha de inicio') });
        this.speedSel = h('select.oc-select', { 'aria-label': t('Speed', 'Velocidad') });
        for (const [label, ms] of SPEEDS) this.speedSel.append(h('option', { value: String(ms), text: label, selected: ms === 1000 }));
        this.speedSel.addEventListener('change', () => {
            const r = this.replay();
            if (r?.state.playing) r.play(Number(this.speedSel.value));
        });
        this.playBtn = btn(t('Play / Pause', 'Reproducir / pausar'), { icon: 'oc-play', text: t('Play', 'Reproducir'), testid: 'replay-play', onClick: () => this.togglePlay() });
        this.root = h(
            'div.oc-replay',
            { 'data-testid': 'replay-strip' },
            h('b.oc-replay-title', { text: 'Bar Replay' }),
            btn(t('Click on the chart to pick the start bar', 'Haz clic en el gráfico para elegir la vela de inicio'), { text: t('Pick bar', 'Elegir vela'), cls: 'oc-btn-primary', testid: 'replay-pick', onClick: () => this.pickBar() }),
            this.dateInput,
            btn(t('Start from date', 'Iniciar desde la fecha'), { text: t('Go to date', 'Ir a fecha'), onClick: () => void this.startFromDate() }),
            this.playBtn,
            btn(t('Step forward one bar', 'Avanzar una vela'), { icon: 'oc-step', text: t('Step', 'Paso'), testid: 'replay-step', onClick: () => this.step() }),
            this.speedSel,
            btn(t('Exit replay and return to live', 'Salir del replay y volver al tiempo real'), { icon: 'oc-stop', text: t('Exit', 'Salir'), testid: 'replay-exit', onClick: () => this.exit() }),
            this.status,
        );
    }

    private replay() {
        return workspace()?.replay ?? null;
    }

    get isOpen(): boolean {
        return this.undock !== null;
    }

    open(): void {
        if (this.undock) return;
        this.undock = this.ctx.dockStrip(this.root, { position: 'above-bottombar' });
        const r = this.replay();
        if (r) {
            this.offs.push(
                r.on('replay:start', () => this.paint()),
                r.on('replay:step', () => this.paint()),
                r.on('replay:play', () => this.paint()),
                r.on('replay:pause', () => this.paint()),
                r.on('replay:end', (e) => {
                    this.paint(e.reason === 'finished' ? t('End of history: replay finished.', 'Fin del historial: el replay terminó.') : t('Replay ended.', 'Replay finalizado.'));
                }),
            );
        }
        this.paint();
    }

    close(): void {
        this.cancelPick();
        for (const off of this.offs.splice(0)) off();
        this.undock?.();
        this.undock = null;
    }

    private paint(message?: string): void {
        const r = this.replay();
        const st = r?.state;
        const playing = !!st?.playing;
        this.playBtn.querySelector('span:last-child')!.textContent = playing ? t('Pause', 'Pausar') : t('Play', 'Reproducir');
        if (message) {
            this.status.textContent = message;
            return;
        }
        if (!st?.active) {
            this.status.textContent = t('Pick a starting bar (click on chart) or choose a date.', 'Elige la vela de inicio (clic en el gráfico) o una fecha.');
            return;
        }
        const when = st.cursorTime ? new Date(st.cursorTime).toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' }) : '—';
        this.status.textContent = `${playing ? t('Playing', 'Reproduciendo') : t('Paused', 'En pausa')} · ${when} · ${t(`${st.remaining} bars left`, `faltan ${st.remaining} velas`)}`;
    }

    private pickBar(): void {
        this.cancelPick();
        this.status.textContent = t('Click on the bar where you want to start...', 'Haz clic en la vela desde la que quieres empezar…');
        const chart = this.ctx.chart;
        const off = chart.renderer.onClick((e) => {
            if (e.time === null) return;
            this.cancelPick();
            void this.start(e.time);
        });
        this.picking = off;
    }

    private cancelPick(): void {
        this.picking?.();
        this.picking = null;
    }

    private async startFromDate(): Promise<void> {
        const dt = Date.parse(this.dateInput.value);
        if (!Number.isFinite(dt)) {
            this.status.textContent = t('Invalid date.', 'Fecha inválida.');
            return;
        }
        await this.start(dt);
    }

    private async start(from: number): Promise<void> {
        const r = this.replay();
        if (!r) return;
        try {
            await r.start({ from });
            this.paint();
        } catch (err) {
            this.paint(`${t('Could not start', 'No se pudo iniciar')}: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    private togglePlay(): void {
        const r = this.replay();
        if (!r?.state.active) {
            this.paint(t('Pick a starting bar first.', 'Primero elige la vela de inicio.'));
            return;
        }
        if (r.state.playing) r.pause();
        else r.play(Number(this.speedSel.value));
        this.paint();
    }

    private step(): void {
        const r = this.replay();
        if (!r?.state.active) {
            this.paint(t('Pick a starting bar first.', 'Primero elige la vela de inicio.'));
            return;
        }
        r.step();
        this.paint();
    }

    exit(): void {
        const r = this.replay();
        if (r?.state.active) r.stop();
        this.close();
    }
}

let strip: ReplayStrip | null = null;

export function registerReplay(): void {
    registerWidgetAttachment({
        id: 'oc.replay',
        mount(ctx) {
            strip = new ReplayStrip(ctx);
            return () => {
                strip?.close();
                strip = null;
            };
        },
    });
    registerWidgetAction({
        id: 'oc.replay',
        target: 'topbar',
        align: 'left',
        icon: 'oc-replay',
        label: 'Replay',
        run: () => {
            if (!strip) return;
            if (strip.isOpen) strip.exit();
            else strip.open();
        },
    });
}
