import { registerSidePanel, type WidgetContext } from '@luxalgo/vela/plugin';
import { Dialog } from '@luxalgo/vela/ui';
import { workspace } from '../app/app';
import { t } from '../app/i18n';
import { downloadText, pickFile } from '../app/storage';
import { btn, confirmDialog, fmtDate, h } from '../app/ui';
import { editor } from './editor';
import * as lib from './library';
import { LANGUAGE_LABEL, addScript, dataWarning, ensureConsent, macroNote, parseMeta } from './scripts';

export async function addLibraryScript(ctx: WidgetContext, id: string): Promise<boolean> {
    const s = lib.getScript(id);
    if (!s) return false;
    if (s.language === 'pinets-js' && !(await ensureConsent(ctx.host, s.source, parseMeta(s.source).title))) return false;
    const res = await addScript(ctx.chart, s.source, { language: s.language, libId: s.id });
    if (res.ok) {
        ctx.stateChanged();
        const missing = dataWarning(s.source);
        const approx = macroNote(s.source, false);
        if (missing) workspace()?.toast(`"${s.name}": ${missing}`, 'info', 12_000);
        else if (approx) workspace()?.toast(`${t('Added', 'Agregado')}: ${s.name}. ${approx}`, 'info', 10_000);
        else ctx.toast(`${t('Added', 'Agregado')}: ${s.name}`, 'success');
        return true;
    }
    ctx.toast(`${t('Error in', 'Error en')} "${s.name}": ${res.error}`, 'error');
    return false;
}

function editDetails(ctx: WidgetContext, s: lib.LibraryScript): void {
    const name = h('input.oc-input', { type: 'text', value: s.name });
    const desc = h('textarea.oc-input', { rows: 3 });
    desc.value = s.description;
    const cat = h('select.oc-select');
    for (const c of lib.CATEGORIES) cat.append(h('option', { value: c, text: c, selected: c === s.category }));
    const body = h(
        'div.oc-form',
        {},
        h('label.oc-field', {}, h('span', { text: t('Name', 'Nombre') }), name),
        h('label.oc-field', {}, h('span', { text: t('Description', 'Descripción') }), desc),
        h('label.oc-field', {}, h('span', { text: t('Category', 'Categoría') }), cat),
    );
    const ok = h('button.oc-btn.oc-btn-primary', { type: 'button', text: t('Save', 'Guardar') });
    const cancel = h('button.oc-btn', { type: 'button', text: t('Cancel', 'Cancelar') });
    const dlg: Dialog = new Dialog({
        title: t('Script details', 'Datos del script'),
        content: body,
        footer: h('div.oc-dialog-actions', {}, cancel, ok),
        host: ctx.host,
        onOpenChange: (o) => !o && setTimeout(() => dlg.destroy(), 300),
    });
    cancel.onclick = () => dlg.hide();
    ok.onclick = () => {
        lib.updateScript(s.id, { name: name.value.trim() || s.name, description: desc.value.trim(), category: cat.value });
        dlg.hide();
    };
    dlg.show();
}

export function registerLibraryPanel(): void {
    registerSidePanel({
        id: 'oc.library',
        title: t('My Indicators', 'Mis indicadores'),
        icon: 'oc-library',
        order: 30,
        width: 340,
        resizable: true,
        minWidth: 280,
        maxWidth: 640,
        mount(ctx, body) {
            let query = '';
            let category = '';
            let onlyFav = false;
            body.classList.add('oc-panel');

            const search = h('input.oc-input', { type: 'search', placeholder: t('Search by name or description...', 'Buscar por nombre o descripción…'), 'aria-label': t('Search scripts', 'Buscar scripts'), 'data-testid': 'lib-search' });
            search.addEventListener('input', () => {
                query = search.value.trim().toLowerCase();
                paint();
            });
            const catSel = h('select.oc-select', { 'aria-label': t('Category', 'Categoría') }, h('option', { value: '', text: t('All categories', 'Todas las categorías') }));
            for (const c of lib.CATEGORIES) catSel.append(h('option', { value: c, text: c }));
            catSel.addEventListener('change', () => {
                category = catSel.value;
                paint();
            });
            const favBtn = btn(t('Favorites only', 'Solo favoritos'), {
                icon: 'oc-star',
                onClick: () => {
                    onlyFav = !onlyFav;
                    favBtn.classList.toggle('on', onlyFav);
                    paint();
                },
            });
            const toolbar = h(
                'div.oc-panel-tools',
                {},
                h('div.oc-row', {}, search),
                h('div.oc-row', {}, catSel, favBtn),
                h(
                    'div.oc-row.oc-wrap',
                    {},
                    btn(t('New Pine indicator', 'Nuevo indicador Pine'), { icon: 'oc-plus', text: 'Pine', onClick: () => void editor()?.newDoc('pine') }),
                    btn(t('New PineTS (JavaScript) indicator', 'Nuevo indicador PineTS (JavaScript)'), { icon: 'oc-plus', text: 'JS', onClick: () => void editor()?.newDoc('pinets-js') }),
                    btn(t('Import .pine / .js / .json files', 'Importar archivos .pine / .js / .json'), { text: t('Import', 'Importar'), onClick: () => void importFiles() }),
                    btn(t('Export entire library (.json)', 'Exportar toda la biblioteca (.json)'), {
                        text: t('Export', 'Exportar'),
                        onClick: () => downloadText(`my-indicators-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify({ app: 'tradingspot-by-tpfx', kind: 'library', scripts: lib.exportLibrary() }, null, 2), 'application/json'),
                    }),
                    btn(t('Restore any missing sample scripts', 'Volver a agregar los ejemplos que falten'), {
                        text: t('Examples', 'Ejemplos'),
                        onClick: () => {
                            const n = lib.seedExamples();
                            ctx.toast(n ? t(`${n} examples restored`, `${n} ejemplos restaurados`) : t('All examples are already present', 'Ya están todos los ejemplos'), 'info');
                        },
                    }),
                ),
            );
            const list = h('div.oc-list', { 'data-testid': 'lib-list' });
            body.append(toolbar, list);

            async function importFiles(): Promise<void> {
                const files = await pickFile('.pine,.txt,.js,.ts,.json', true);
                let n = 0;
                for (const f of files) {
                    if (f.size > 5_000_000) continue;
                    const text = await f.text();
                    if (/\.json$/i.test(f.name)) {
                        try {
                            const data = JSON.parse(text) as { scripts?: unknown };
                            n += lib.importLibrary(Array.isArray(data) ? data : data.scripts);
                        } catch {
                            ctx.toast(t(`"${f.name}" is not valid JSON`, `«${f.name}» no es un JSON válido`), 'error');
                        }
                        continue;
                    }
                    lib.createScript({ name: f.name.replace(/\.(pine|txt|js|ts)$/i, ''), source: text, language: lib.languageOfFile(f.name, text) });
                    n++;
                }
                if (n) ctx.toast(t(`${n} script(s) imported`, `${n} script(s) importado(s)`), 'success');
            }

            function paint(): void {
                const items = lib.scripts().filter((s) => {
                    if (onlyFav && !s.favorite) return false;
                    if (category && s.category !== category) return false;
                    if (query && !`${s.name} ${s.description} ${s.category}`.toLowerCase().includes(query)) return false;
                    return true;
                });
                list.replaceChildren();
                if (!items.length) {
                    list.append(
                        h('div.oc-empty', {
                            text: lib.scripts().length
                                ? t('No scripts match those filters.', 'No hay scripts con esos filtros.')
                                : t('Your library is empty. Create a script or import .pine files.', 'Tu biblioteca está vacía. Crea un script o importa archivos .pine.'),
                        }),
                    );
                    return;
                }
                for (const s of items) {
                    const star = btn(s.favorite ? t('Remove favorite', 'Quitar de favoritos') : t('Mark as favorite', 'Marcar como favorito'), {
                        icon: s.favorite ? 'oc-star-fill' : 'oc-star',
                        cls: 'oc-star' + (s.favorite ? ' on' : ''),
                        onClick: () => lib.updateScript(s.id, { favorite: !s.favorite }),
                    });
                    const row = h(
                        'div.oc-lib-row',
                        { 'data-testid': 'lib-row', 'data-name': s.name },
                        h(
                            'div.oc-lib-head',
                            {},
                            star,
                            h('div.oc-lib-title', {}, h('b', { text: s.name }), h('span.oc-badge', { text: s.language === 'pine' ? 'Pine' : 'JS' }), h('span.oc-muted', { text: s.category })),
                        ),
                        s.description ? h('div.oc-lib-desc', { text: s.description }) : null,
                        h('div.oc-lib-meta', { text: `${t('Created', 'Creado')} ${fmtDate(s.createdAt)} · ${t('Updated', 'Modificado')} ${fmtDate(s.updatedAt)}` }),
                        h(
                            'div.oc-lib-actions',
                            {},
                            btn(t('Add to chart', 'Agregar al gráfico'), { icon: 'oc-plus', text: t('Add', 'Agregar'), cls: 'oc-btn-primary', testid: 'lib-add', onClick: () => void addLibraryScript(ctx, s.id) }),
                            btn(t('Open in editor', 'Abrir en el editor'), { icon: 'oc-code', text: t('Edit', 'Editar'), testid: 'lib-edit', onClick: () => void editor()?.openLibraryScript(s.id) }),
                            btn(t('Name, description and category', 'Nombre, descripción y categoría'), { text: t('Details', 'Datos'), onClick: () => editDetails(ctx, s) }),
                            btn(t('Duplicate', 'Duplicar'), { text: t('Duplicate', 'Duplicar'), onClick: () => lib.duplicateScript(s.id) }),
                            btn(t('Export to file', 'Exportar a archivo'), { text: t('Export', 'Exportar'), onClick: () => downloadText(lib.safeFileName(s.name) + lib.fileExtension(s.language), s.source) }),
                            btn(t('Delete from library', 'Eliminar de la biblioteca'), {
                                icon: 'oc-trash',
                                cls: 'oc-btn-danger-ghost',
                                onClick: async () => {
                                    if (await confirmDialog(ctx.host, t('Delete script', 'Eliminar script'), t(`Delete "${s.name}" from My Indicators? Indicators already on the chart will stay.`, `¿Eliminar «${s.name}» de «Mis indicadores»? Los indicadores ya agregados al gráfico no se quitan.`), t('Delete', 'Eliminar'), true)) {
                                        lib.deleteScript(s.id);
                                    }
                                },
                            }),
                        ),
                        h('div.oc-lib-lang', { text: LANGUAGE_LABEL[s.language] }),
                    );
                    list.append(row);
                }
            }

            const off = lib.libraryChanged.on(paint);
            paint();
            return { onOpen: paint, destroy: off };
        },
    });
}
