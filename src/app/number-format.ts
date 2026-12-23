import type { VelaFormatters } from '@luxalgo/vela';
import { lang } from './i18n';

const AXIS_SURFACES = new Set(['priceAxis', 'crosshair', 'lastPrice']);
const COMPACT_FROM = 1e6;
const AXIS_CHARS = 9;

const compactByLang = {
    en: new Intl.NumberFormat('en-US', { notation: 'compact', compactDisplay: 'short', maximumFractionDigits: 2 }),
    es: new Intl.NumberFormat('es', { notation: 'compact', compactDisplay: 'short', maximumFractionDigits: 2 }),
};
const grouped = new Map<string, Intl.NumberFormat>();
function fullFmt(value: number, decimals: number): string {
    const l = lang() === 'es' ? 'es' : 'en-US';
    const d = Math.max(0, Math.min(8, Math.round(decimals)));
    const key = `${l}:${d}`;
    let nf = grouped.get(key);
    if (!nf) {
        nf = new Intl.NumberFormat(l, { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: true });
        grouped.set(key, nf);
    }
    return nf.format(value);
}

export const APP_FORMATTERS: Partial<VelaFormatters> = {
    price(value, ctx) {
        const text = ctx.fallback();
        if (ctx.mode !== 'price' || !Number.isFinite(value) || Math.abs(value) < COMPACT_FROM) return text;
        if (AXIS_SURFACES.has(ctx.surface)) return text.length > AXIS_CHARS ? compactByLang[lang()].format(value) : text;
        return fullFmt(value, ctx.decimals);
    },
};
