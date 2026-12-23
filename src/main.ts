import { bootNotice } from './app/boot';
import { VelaWorkspace } from '@luxalgo/vela/workspace';
import { BinanceProvider } from '@luxalgo/vela/providers/binance';
import { CoinbaseProvider } from '@luxalgo/vela/providers/coinbase';
import { HyperliquidProvider } from '@luxalgo/vela/providers/hyperliquid';
import { withThreeDay } from './market/three-day';
import { withFuturesStream } from './market/binance-futures';
import { MacroProvider } from './market/macro';
import { registerHistoryAutoload } from './market/history';
import { APP_FORMATTERS } from './app/number-format';
import { registerLocale } from '@luxalgo/vela/plugin';
import es from '@luxalgo/vela/locales/es';
import { ES_EXTRA } from './app/locale-es-extra';
import { PineWorkerEngine } from '@luxalgo/vela-pinets';
import { setWorkspace } from './app/app';
import { registerBackup } from './app/backup';
import { registerAuth } from './firebase/sync';
import { registerAppIcons } from './app/icons';
import { lang, registerLangAction } from './app/i18n';
import { registerStatus } from './app/status';
import { WORKSPACE_KEY } from './app/storage';
import { THEME_IDS, registerThemeActions, registerThemes, themeMode } from './app/theme';
import { registerWatermarkLogo } from './app/watermark';
import { registerAlerts } from './alerts/alerts';
import { registerIndicatorPicker } from './indicators/picker';
import { registerEditor } from './pine/editor';
import { registerLibraryPanel } from './pine/library-panel';
import { createSandboxedWorker } from './pine/sandbox';
import { onRestoreNotice, registerScriptPersistence } from './pine/scripts';
import { registerReplay } from './replay/replay';
import { registerStrategyTester } from './strategy/tester';
import { registerWatchlistPanel } from './watchlist/panel';
import '@fontsource-variable/montserrat';
import './styles/app.css';

const currentLang = lang();
if (currentLang === 'es') {
    registerLocale(es);
    registerLocale(ES_EXTRA);
}
registerAppIcons();
registerThemes();
registerThemeActions();
registerLangAction();
registerScriptPersistence();
registerIndicatorPicker();
registerEditor();
registerLibraryPanel();
registerWatchlistPanel();
registerAlerts();
registerReplay();
registerStrategyTester();
registerStatus();
registerBackup();
registerAuth();
registerHistoryAutoload();
registerWatermarkLogo();

const mode = themeMode();
document.documentElement.dataset.ocTheme = mode;

const ws = new VelaWorkspace('#app', {
    layout: '1',
    symbol: 'BINANCE:BTCUSDT',
    timeframe: '240',
    bars: 3000,
    live: true,
    theme: THEME_IDS[mode],
    locale: currentLang,
    formatters: APP_FORMATTERS,
    autofocus: true,
    providers: {
        binance: () => withThreeDay(withFuturesStream(new BinanceProvider())),
        coinbase: () => withThreeDay(new CoinbaseProvider()),
        hyperliquid: () => withThreeDay(new HyperliquidProvider()),
        economics: () => new MacroProvider('economics'),
        fx: () => new MacroProvider('fx'),
        fx_idc: () => new MacroProvider('fx_idc'),
    },
    engines: {
        pine: () => new PineWorkerEngine({ props: 'strategy', createWorker: () => createSandboxedWorker('pine') }),
        'pinets-js': () => new PineWorkerEngine({ props: 'strategy', createWorker: () => createSandboxedWorker('pinets-js') }),
    },
    defaultLanguage: 'pine',
    timeframes: ['1', '3', '5', '15', '30', '60', '120', '240', '360', '480', '720', 'D', '3D', 'W', 'M'],
    topbar: {
        left: ['oc.brand', 'symbol', 'compare', 'timeframes', 'style', 'indicators', 'oc.editor', 'oc.replay', 'layout', 'undo-redo'],
        right: ['oc.status', 'actions', 'alerts', 'oc.auth', 'oc.lang', 'oc.theme', 'oc.backup', 'screenshot', 'fullscreen'],
    },
    sidebar: { top: ['oc.watchlist', 'oc.alerts', 'oc.library', 'oc.tester', '|', 'objects', 'dataWindow'] },
    persist: WORKSPACE_KEY,
});
setWorkspace(ws);
onRestoreNotice((msg) => ws.toast(msg, 'info', 6000));
if (bootNotice) ws.toast(bootNotice.message, bootNotice.kind, 6000);

void ws.chart.ready().then(() => document.getElementById('oc-splash')?.remove());

(window as unknown as { __ws: VelaWorkspace }).__ws = ws;
