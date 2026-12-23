import { createTheme, registerTheme } from '@luxalgo/vela';
import { registerWidgetAction, type WidgetContext } from '@luxalgo/vela/plugin';
import { Dialog } from '@luxalgo/vela/ui';
import { workspace, VERSIONS } from './app';
import { t } from './i18n';
import { load, save } from './storage';

export type ThemeMode = 'dark' | 'light';
export const THEME_IDS: Record<ThemeMode, string> = { dark: 'tradingspot-dark', light: 'tradingspot-light' };

export const BRAND = {
    ink: '#041111',
    ink2: '#0D1916',
    deep: '#042320',
    pine: '#02403B',
    teal: '#027268',
    green: '#25A091',
    mint: '#51DFC5',
} as const;

export const BRAND_FONT = "'Montserrat Variable', Montserrat, 'Segoe UI', system-ui, sans-serif";

export function registerThemes(): void {
    registerTheme({
        id: THEME_IDS.dark,
        label: t('Tradingspot Dark', 'Tradingspot Oscuro'),
        theme: createTheme({
            base: 'dark',
            accent: BRAND.green,
            radius: 'md',
            colors: { background: BRAND.ink, grid: '#0B1F1C', border: '#123430', up: BRAND.green, down: '#EF5350', accent: BRAND.green },
            tokens: { font: BRAND_FONT, 'accent-bright': '#2EB5A3', 'fg-on-fill': '#FFFFFF', 'surface-elev': BRAND.ink2, 'surface-overlay': BRAND.ink2 },
        }),
    });
    registerTheme({
        id: THEME_IDS.light,
        label: t('Tradingspot Light', 'Tradingspot Claro'),
        theme: createTheme({
            base: 'light',
            accent: BRAND.teal,
            radius: 'md',
            colors: { background: '#FFFFFF', grid: '#EDF3F2', border: '#D3E0DD', up: BRAND.green, down: '#E5484D', accent: BRAND.teal },
            tokens: { font: BRAND_FONT, 'accent-bright': '#03857A', 'fg-on-fill': '#FFFFFF' },
        }),
    });
}

export const themeMode = (): ThemeMode => load<ThemeMode>('theme', 'dark');

export function applyThemeMode(mode: ThemeMode): void {
    save('theme', mode);
    document.documentElement.dataset.ocTheme = mode;
    workspace()?.setTheme(THEME_IDS[mode]);
}

function aboutDialog(ctx: WidgetContext): void {
    const body = document.createElement('div');
    body.className = 'oc-about';
    body.innerHTML = `
      <div class="oc-about-head">
        <span class="oc-about-logo"></span>
        <div>
          <b>Tradingspot by TPFX</b>
          <small>v${VERSIONS.app} · ${t('Free technical analysis platform', 'Plataforma gratuita de análisis técnico')}</small>
        </div>
        <img class="oc-about-tpfx" src="./brand/tpfx-logo.png" alt="TPFX" />
      </div>
      <p>${t(
          'Technical analysis and charting platform by Team Profits FX (TPFX). Public market data from Binance, Coinbase and Hyperliquid (no API keys required).',
          'Plataforma de análisis técnico y gráficos por Team Profits FX (TPFX). Datos de mercado públicos de Binance, Coinbase y Hyperliquid (sin claves de API).',
      )}</p>
      <table class="oc-kv">
        <tr><td>${t('Chart Engine', 'Motor de gráficos')}</td><td>Vela™ ${VERSIONS.vela} (LuxAlgo, Apache-2.0)</td></tr>
        <tr><td>${t('Script Engine', 'Motor de scripts')}</td><td>PineTS ${VERSIONS.pinets} (LuxAlgo, AGPL-3.0)</td></tr>
        <tr><td>${t('Vela–PineTS Bridge', 'Puente Vela–PineTS')}</td><td>vela-pinets ${VERSIONS.velaPinets} (LuxAlgo, AGPL-3.0)</td></tr>
        <tr><td>${t('Code Editor', 'Editor de código')}</td><td>Monaco Editor ${VERSIONS.monaco} (Microsoft, MIT)</td></tr>
      </table>
      <p class="oc-muted">${t('Charts powered by', 'Gráficos con tecnología')} <a href="https://velacharts.dev" target="_blank" rel="noopener noreferrer">Vela™</a>.
      ${t(
          'Pine Script® is a trademark of TradingView, Inc.; this application is not affiliated with TradingView or LuxAlgo. Signals shown in sample indicators are technical examples only, not financial advice.',
          'Pine Script® es una marca de TradingView, Inc.; esta aplicación no está afiliada a TradingView ni a LuxAlgo. Las señales de los indicadores de ejemplo son ejemplos técnicos, no recomendaciones de inversión.',
      )}</p>`;
    const dlg = new Dialog({
        title: t('About Tradingspot by TPFX', 'Acerca de Tradingspot by TPFX'),
        content: body,
        host: ctx.host,
        closeOnBackdrop: true,
        onOpenChange: (o) => !o && setTimeout(() => dlg.destroy(), 300),
    });
    dlg.show();
}

export function registerThemeActions(): void {
    registerWidgetAction({
        id: 'oc.brand',
        target: 'topbar',
        align: 'left',
        order: -1000,
        icon: 'oc-logo',
        label: 'Tradingspot by TPFX',
        run: (ctx) => aboutDialog(ctx),
    });
    registerWidgetAction({
        id: 'oc.theme',
        target: 'topbar',
        icon: 'oc-sun',
        iconOnly: true,
        label: t('Toggle light/dark theme', 'Cambiar tema claro/oscuro'),
        run: () => applyThemeMode(themeMode() === 'dark' ? 'light' : 'dark'),
    });
}
