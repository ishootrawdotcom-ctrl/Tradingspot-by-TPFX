import { createTheme, registerTheme } from '@luxalgo/vela';
import { registerWidgetAction, type WidgetContext } from '@luxalgo/vela/plugin';
import { Dialog } from '@luxalgo/vela/ui';
import { workspace } from './app';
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
    body.className = 'oc-about-modal';
    body.innerHTML = `
      <div class="oc-about-top">
        <div class="oc-about-badges">
          <span class="oc-about-icon-badge">
            <svg width="22" height="22" viewBox="0 0 64 64" fill="none">
              <circle cx="32" cy="32" r="24" stroke="currentColor" stroke-width="5"/>
              <rect x="20" y="33" width="5.5" height="11" rx="2.5" fill="#25A091"/>
              <rect x="29.25" y="20" width="5.5" height="24" rx="2.5" fill="#51DFC5"/>
              <rect x="38.5" y="26" width="5.5" height="18" rx="2.5" fill="#25A091"/>
            </svg>
          </span>
          <img class="oc-about-gold-wolf" src="./brand/eduardo.jpg" alt="TPFX" />
        </div>
        <div class="oc-about-title-block">
          <div class="oc-about-title-name">Tradingspot by TPFX</div>
          <div class="oc-about-title-sub">v1.0.0 · ${t('free & open access', 'acceso libre y gratuito')}</div>
        </div>
      </div>

      <p class="oc-about-desc">${t(
          'Technical analysis platform. Public live market data from Binance, Coinbase, Hyperliquid and Kraken (no API keys required).',
          'Plataforma de análisis técnico. Datos de mercado públicos en vivo de Binance, Coinbase, Hyperliquid y Kraken (sin claves de API).',
      )}</p>

      <div class="oc-about-creator-card">
        <div class="oc-about-avatar-wrap">
          <img class="oc-about-avatar" src="https://raw.githubusercontent.com/ishootrawdotcom-ctrl/Tradingspot-by-TPFX/main/public/brand/eduardo.jpg" onerror="this.src='./brand/tpfx-logo.png'" alt="Eduardo Rincón" />
        </div>
        <div class="oc-about-creator-info">
          <div class="oc-about-creator-header">
            <span class="oc-about-creator-name">Eduardo Rincón</span>
            <span class="oc-about-tpfx-tag">TPFX</span>
          </div>
          <div class="oc-about-creator-role">${t('Trader & Founder · Team Profits FX', 'Trader y Fundador · Team Profits FX')}</div>
          <div class="oc-about-creator-quote">${t(
              'Welcome to my free trading platform. Built so every trader can analyze Nasdaq, Forex, Crypto & Commodities with zero limits.',
              'Bienvenido a mi plataforma de trading gratuita. Creada para que cada trader pueda analizar Nasdaq, Forex, Cripto y Materias Primas sin límites.',
          )}</div>
        </div>
      </div>

      <div class="oc-about-actions">
        <a class="oc-about-btn oc-about-btn-telegram" href="https://t.me/+dJBq3jsXzpI4Mjkx" target="_blank" rel="noopener noreferrer">
          ${t('Join Free Telegram Community', 'Unirme al Telegram Gratuito')}
        </a>
        <a class="oc-about-btn oc-about-btn-website" href="https://www.teamprofitsfx.com" target="_blank" rel="noopener noreferrer">
          www.teamprofitsfx.com
        </a>
      </div>
    `;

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
