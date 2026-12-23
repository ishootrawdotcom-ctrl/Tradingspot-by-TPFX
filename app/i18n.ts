import { registerWidgetAction } from '@luxalgo/vela/plugin';

export type AppLang = 'en' | 'es';
const LANG_KEY = 'oc.lang';

export function lang(): AppLang {
    try {
        return localStorage.getItem(LANG_KEY) === 'es' ? 'es' : 'en';
    } catch {
        return 'en';
    }
}

export function setLang(next: AppLang): void {
    try {
        localStorage.setItem(LANG_KEY, next);
    } catch {
        /* ignore */
    }
    location.reload();
}

export const t = (en: string, es: string): string => (lang() === 'es' ? es : en);
export const dateLocale = (): string => (lang() === 'es' ? 'es' : 'en-US');

export function registerLangAction(): void {
    const cur = lang();
    registerWidgetAction({
        id: 'oc.lang',
        target: 'topbar',
        label: cur === 'en' ? 'EN / ES' : 'ES / EN',
        run: () => setLang(cur === 'en' ? 'es' : 'en'),
    });
}
