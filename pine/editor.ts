import type * as Monaco from 'monaco-editor';
import type { IndicatorHandle } from '@luxalgo/vela';
import { registerLegendAction, registerWidgetAction, registerWidgetAttachment, type WidgetContext } from '@luxalgo/vela/plugin';
import { VERSIONS } from '../app/app';
import { dateLocale, t } from '../app/i18n';
import { downloadText, load, pickFile, save } from '../app/storage';
import { btn, confirmDialog, fmtDate, h, icon, pickDialog, promptDialog } from '../app/ui';
import { AI_LINKS, copyAiPrompt } from './ai-prompt';
import { BLANK_JS, BLANK_PINE } from './examples';
import * as lib from './library';
import { stopScripts } from './sandbox';
import {
    LANGUAGE_LABEL,
    addScript,
    appScripts,
    dataWarning,
    ensureConsent,
    libraryIdOf,
    macroNote,
    modeProblem,
    parseMeta,
    updateScript,
    type ScriptLanguage,
} from './scripts';

interface EditorDoc {
    libId?: string;
    name: string;
    language: ScriptLanguage;
    source: string;
    linkedId?: string;
}

type LogKind = 'info' | 'ok' | 'warn' | 'error';

let monacoReady: Promise<typeof Monaco> | null = null;
function loadMonaco(): Promise<typeof Monaco> {
    monacoReady ??= import('./monaco-setup').then((m) => m.setupMonaco());
    return monacoReady;
}

const MIN_H = 160;

class PineEditor {
    readonly root: HTMLElement;
    private undock: ReturnType<WidgetContext['dockStrip']> | null = null;
    private monaco: typeof Monaco | null = null;
    private editor: Monaco.editor.IStandaloneCodeEditor | null = null;
    private doc: EditorDoc;
    private savedSource: string;
    private lastError: string | null = null;
    private maximized = false;
    private hiddenByFullscreen = false;
    private readonly nameEl: HTMLElement;
    private readonly dirtyEl: HTMLElement;
    private readonly modeSel: HTMLSelectElement;
    private readonly codeEl: HTMLElement;
    private readonly consoleEl: HTMLElement;
    private readonly linkEl: HTMLElement;
    private readonly fallback: HTMLTextAreaElement;
    private errorSub: (() => void) | null = null;
    private saveTimer = 0;

    constructor(private readonly ctx: WidgetContext) {
        const stored = load<EditorDoc | null>('editorDoc', null);
        this.doc = stored && typeof stored.source === 'string' ? stored : { name: t('My indicator', 'Mi indicador'), language: 'pine', source: BLANK_PINE };
        this.savedSource = this.doc.libId ? (lib.getScript(this.doc.libId)?.source ?? '') : '';

        this.nameEl = h('span.oc-ed-name', { title: t('Script name', 'Nombre del script') });
        this.dirtyEl = h('span.oc-ed-dirty', { title: t('Unsaved changes in library', 'Cambios sin guardar en la biblioteca'), text: '●' });
        this.linkEl = h('span.oc-ed-link');
        this.modeSel = h('select.oc-select', { 'aria-label': t('Execution mode', 'Modo de ejecución'), 'data-testid': 'editor-mode' });
        for (const lang of ['pine', 'pinets-js'] as ScriptLanguage[]) this.modeSel.append(h('option', { value: lang, text: LANGUAGE_LABEL[lang] }));
        this.modeSel.addEventListener('change', () => this.setLanguage(this.modeSel.value as ScriptLanguage));

        this.codeEl = h('div.oc-ed-code', { 'data-testid': 'editor-code' });
        this.fallback = h('textarea.oc-ed-fallback', { spellcheck: 'false', 'aria-label': t('Code', 'Código') });
        this.consoleEl = h('div.oc-ed-console', { role: 'log', 'aria-live': 'polite', 'data-testid': 'editor-console' });

        const resize = h('div.oc-ed-resize', { title: t('Drag to resize height', 'Arrastra para cambiar la altura') });
        this.wireResize(resize);

        const bar = h(
            'div.oc-ed-bar',
            {},
            h('div.oc-ed-group', {}, icon('oc-code'), this.nameEl, this.dirtyEl, this.modeSel, this.linkEl),
            h(
                'div.oc-ed-group',
                {},
                btn(t('New script', 'Nuevo script'), { text: t('New', 'Nuevo'), onClick: () => void this.newDoc(), testid: 'ed-new' }),
                btn(t('Open from My Indicators', 'Abrir de «Mis indicadores»'), { text: t('Open', 'Abrir'), onClick: () => void this.openFromLibrary(), testid: 'ed-open' }),
                btn(t('Save to My Indicators (Ctrl+S)', 'Guardar en «Mis indicadores» (Ctrl+S)'), { text: t('Save', 'Guardar'), onClick: () => void this.saveToLibrary(), testid: 'ed-save' }),
                btn(t('Duplicate as new script', 'Duplicar como un script nuevo'), { text: t('Duplicate', 'Duplicar'), onClick: () => void this.duplicate() }),
                btn(t('Rename', 'Renombrar'), { text: t('Rename', 'Renombrar'), onClick: () => void this.rename() }),
                btn(t('Import .pine / .js file', 'Importar archivo .pine / .js'), { text: t('Import', 'Importar'), onClick: () => void this.importFiles() }),
                btn(t('Export to file', 'Exportar a archivo'), { text: t('Export', 'Exportar'), onClick: () => this.exportFile() }),
            ),
            h(
                'div.oc-ed-group',
                {},
                btn(t('Run: add or update linked indicator (Ctrl+Enter)', 'Ejecutar: agrega o actualiza el indicador vinculado (Ctrl+Enter)'), { icon: 'oc-play', text: t('Run', 'Ejecutar'), cls: 'oc-btn-primary', onClick: () => void this.run(), testid: 'ed-run' }),
                btn(t('Add a new instance to chart', 'Agregar una instancia nueva al gráfico'), { icon: 'oc-plus', text: t('Add to chart', 'Agregar al gráfico'), onClick: () => void this.addNew(), testid: 'ed-add' }),
                btn(t('Update linked indicator with this code', 'Actualizar el indicador vinculado con este código'), { text: t('Update', 'Actualizar indicador'), onClick: () => void this.updateLinked(), testid: 'ed-update' }),
                btn(t('Remove linked indicator from chart', 'Eliminar del gráfico el indicador vinculado'), { icon: 'oc-trash', text: t('Remove', 'Eliminar del gráfico'), onClick: () => this.removeLinked(), testid: 'ed-remove' }),
                btn(t('Stop running scripts in this mode', 'Detener la ejecución de scripts de este modo'), { icon: 'oc-stop', text: t('Stop', 'Detener'), onClick: () => this.stop(), testid: 'ed-stop' }),
            ),
            h(
                'div.oc-ed-group',
                {},
                btn(t('Copy a prompt to adapt this code to PineTS with AI', 'Copia un prompt para convertir este código a PineTS con una IA'), { icon: 'oc-ai', text: t('Adapt with AI', 'Adaptar con IA'), cls: 'oc-btn-ai', onClick: () => void this.adaptWithAi(), testid: 'ed-ai' }),
                btn(t('Open ChatGPT in a new tab', 'Abrir ChatGPT en una pestaña nueva'), { text: 'ChatGPT', onClick: () => window.open(AI_LINKS.chatgpt, '_blank', 'noopener,noreferrer') }),
                btn(t('Open Claude in a new tab', 'Abrir Claude en una pestaña nueva'), { text: 'Claude', onClick: () => window.open(AI_LINKS.claude, '_blank', 'noopener,noreferrer') }),
            ),
            h(
                'div.oc-ed-group.oc-ed-right',
                {},
                btn(t('Maximize / restore', 'Maximizar / restaurar'), { text: '⤢', onClick: () => this.toggleMaximize() }),
                btn(t('Hide editor', 'Ocultar editor'), { text: '✕', onClick: () => this.close(), testid: 'ed-close' }),
            ),
        );

        const main = h('div.oc-ed-main', {}, this.codeEl, this.consoleEl);
        this.root = h('div.oc-editor', { 'data-testid': 'pine-editor' }, resize, bar, main);
        this.root.style.height = `${Math.max(MIN_H, load<number>('editorHeight', 300))}px`;
        this.root.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                void this.run();
            } else if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S')) {
                e.preventDefault();
                void this.saveToLibrary();
            }
        });
        this.paintHeader();
        this.log(
            'info',
            t(
                `Editor ready · PineTS ${VERSIONS.pinets}. "Pine Script" mode: native v5/v6. "PineTS (JavaScript)" mode: requires permission and runs sandboxed.`,
                `Editor listo · PineTS ${VERSIONS.pinets}. Modo «Pine Script»: v5/v6 nativo. Modo «PineTS (JavaScript)»: requiere tu permiso y corre aislado.`,
            ),
        );

        ctx.fullscreen.onDidChange((on) => {
            if (on && this.isOpen) {
                this.hiddenByFullscreen = true;
                this.detach();
            } else if (!on && this.hiddenByFullscreen) {
                this.hiddenByFullscreen = false;
                this.attach();
            }
        });
    }

    get isOpen(): boolean {
        return this.undock !== null;
    }

    private attach(): void {
        if (this.undock) return;
        this.undock = this.ctx.dockStrip(this.root, { position: 'above-bottombar' });
        if (this.maximized) this.undock.cover(true);
        void this.ensureEditor();
        requestAnimationFrame(() => this.editor?.layout());
    }

    private detach(): void {
        this.undock?.();
        this.undock = null;
    }

    open(): void {
        this.attach();
        save('editorOpen', true);
        setTimeout(() => this.editor?.focus(), 50);
    }

    close(): void {
        this.persistDoc();
        this.detach();
        save('editorOpen', false);
    }

    toggle(): void {
        if (this.isOpen) this.close();
        else this.open();
    }

    private toggleMaximize(): void {
        this.maximized = !this.maximized;
        this.undock?.cover(this.maximized);
        requestAnimationFrame(() => this.editor?.layout());
    }

    private wireResize(handle: HTMLElement): void {
        handle.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            const startY = e.clientY;
            const startH = this.root.getBoundingClientRect().height;
            const move = (ev: PointerEvent): void => {
                const next = Math.min(window.innerHeight - 160, Math.max(MIN_H, startH + (startY - ev.clientY)));
                this.root.style.height = `${next}px`;
                this.editor?.layout();
            };
            const up = (): void => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
                save('editorHeight', Math.round(this.root.getBoundingClientRect().height));
            };
            window.addEventListener('pointermove', move);
            window.addEventListener('pointerup', up);
        });
    }

    private async ensureEditor(): Promise<void> {
        if (this.editor || this.monaco) return;
        this.codeEl.append(h('div.oc-ed-loading', { text: t('Loading editor...', 'Cargando editor…') }));
        try {
            const monaco = await loadMonaco();
            this.monaco = monaco;
            this.codeEl.replaceChildren();
            this.editor = monaco.editor.create(this.codeEl, {
                value: this.doc.source,
                language: this.monacoLanguage(),
                theme: document.documentElement.dataset.ocTheme === 'light' ? 'oc-light' : 'oc-dark',
                automaticLayout: true,
                minimap: { enabled: false },
                fontSize: 13,
                fontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, 'Courier New', monospace",
                tabSize: 4,
                insertSpaces: true,
                scrollBeyondLastLine: false,
                renderWhitespace: 'selection',
                lineNumbers: 'on',
                wordWrap: 'off',
                fixedOverflowWidgets: true,
            });
            this.editor.onDidChangeModelContent(() => {
                this.doc.source = this.editor!.getValue();
                this.paintHeader();
                window.clearTimeout(this.saveTimer);
                this.saveTimer = window.setTimeout(() => this.persistDoc(), 600);
            });
            new MutationObserver(() => {
                monaco.editor.setTheme(document.documentElement.dataset.ocTheme === 'light' ? 'oc-light' : 'oc-dark');
            }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-oc-theme'] });
        } catch (err) {
            console.error('[editor] Monaco failed to load', err);
            this.codeEl.replaceChildren(this.fallback);
            this.fallback.value = this.doc.source;
            this.fallback.addEventListener('input', () => {
                this.doc.source = this.fallback.value;
                this.paintHeader();
                this.persistDoc();
            });
            this.log('warn', t('Could not load Monaco; using plain text editor.', 'No se pudo cargar Monaco; se usa un editor de texto simple.'));
        }
    }

    private monacoLanguage(): string {
        return this.doc.language === 'pinets-js' ? 'javascript' : 'pine';
    }

    private source(): string {
        if (this.editor) return this.editor.getValue();
        if (this.fallback.isConnected) return this.fallback.value;
        return this.doc.source;
    }

    private setSource(source: string): void {
        this.doc.source = source;
        if (this.editor) {
            const model = this.editor.getModel();
            if (model && this.monaco) this.monaco.editor.setModelLanguage(model, this.monacoLanguage());
            this.editor.setValue(source);
        } else this.fallback.value = source;
        this.clearMarkers();
    }

    private setLanguage(language: ScriptLanguage): void {
        this.doc.language = language;
        const model = this.editor?.getModel();
        if (model && this.monaco) this.monaco.editor.setModelLanguage(model, this.monacoLanguage());
        this.paintHeader();
        this.persistDoc();
        const problem = modeProblem(this.source(), language);
        if (problem) this.log('warn', problem);
    }

    private persistDoc(): void {
        this.doc.source = this.source();
        save('editorDoc', this.doc);
    }

    private loadDoc(doc: EditorDoc): void {
        this.doc = { ...doc };
        this.savedSource = doc.libId ? (lib.getScript(doc.libId)?.source ?? '') : '';
        this.modeSel.value = doc.language;
        this.setSource(doc.source);
        this.lastError = null;
        this.paintHeader();
        this.persistDoc();
        if (!this.isOpen) this.open();
    }

    private linked(): IndicatorHandle | null {
        if (!this.doc.linkedId) return null;
        return this.ctx.chart.indicators().find((i) => i.id === this.doc.linkedId) ?? null;
    }

    private paintHeader(): void {
        this.nameEl.textContent = this.doc.name;
        this.modeSel.value = this.doc.language;
        const dirty = this.doc.libId ? this.source() !== this.savedSource : true;
        this.dirtyEl.style.visibility = dirty ? 'visible' : 'hidden';
        const l = this.linked();
        this.linkEl.textContent = l ? `${t('linked', 'vinculado')}: ${parseMeta(l.source ?? '').title}` : t('not linked to chart', 'sin vincular al gráfico');
        this.linkEl.classList.toggle('on', !!l);
    }

    private async confirmDiscard(): Promise<boolean> {
        const dirty = this.doc.libId ? this.source() !== this.savedSource : this.source().trim() !== '' && this.source() !== BLANK_PINE && this.source() !== BLANK_JS;
        if (!dirty) return true;
        return confirmDialog(this.ctx.host, t('Unsaved changes', 'Cambios sin guardar'), t(`"${this.doc.name}" has unsaved changes in My Indicators. Discard them?`, `«${this.doc.name}» tiene cambios que no guardaste en «Mis indicadores». ¿Descartarlos?`), t('Discard', 'Descartar'), true);
    }

    log(kind: LogKind, text: string): void {
        const tm = new Date().toLocaleTimeString(dateLocale(), { hour12: false });
        const prefix = { info: 'ℹ', ok: '✔', warn: '⚠', error: '✖' }[kind];
        const line = h(`div.oc-log.oc-log-${kind}`, {}, h('span.oc-log-time', { text: tm }), h('span', { text: `${prefix} ${text}` }));
        this.consoleEl.append(line);
        while (this.consoleEl.childElementCount > 200) this.consoleEl.firstElementChild?.remove();
        this.consoleEl.scrollTop = this.consoleEl.scrollHeight;
    }

    private clearMarkers(): void {
        const model = this.editor?.getModel();
        if (model && this.monaco) this.monaco.editor.setModelMarkers(model, 'oc', []);
    }

    private reportError(prefix: string, message: string): void {
        this.lastError = message;
        const pos = /\bat (\d+):(\d+)\b/.exec(message) ?? /\bline (\d+)(?:[:, ]+col(?:umn)? (\d+))?/i.exec(message) ?? /\blínea (\d+)/i.exec(message);
        const where = pos ? ` (${t('line', 'línea')} ${pos[1]}${pos[2] ? `, ${t('column', 'columna')} ${pos[2]}` : ''})` : '';
        this.log('error', `${prefix}${where}: ${message}`);
        const model = this.editor?.getModel();
        if (model && this.monaco && pos) {
            const line = Math.min(model.getLineCount(), Math.max(1, Number(pos[1])));
            const col = pos[2] ? Math.max(1, Number(pos[2])) : 1;
            this.monaco.editor.setModelMarkers(model, 'oc', [
                { severity: this.monaco.MarkerSeverity.Error, message, startLineNumber: line, startColumn: col, endLineNumber: line, endColumn: model.getLineMaxColumn(line) },
            ]);
            this.editor?.revealLineInCenter(line);
        }
        if (/is not a function|is not defined|not supported|unsupported|no soportad/i.test(message)) {
            this.log('info', t('This looks like a function PineTS does not support. You can use "Adapt with AI" to generate a compatible version.', 'Parece una función que PineTS no soporta. Puedes usar «Adaptar con IA» para generar una versión compatible.'));
        }
    }

    private watch(handle: IndicatorHandle): void {
        this.errorSub?.();
        const offErr = handle.on('error', ({ error }) => {
            if (handle.id === this.doc.linkedId) this.reportError(t('Runtime error', 'Error de ejecución'), error.message);
        });
        const offRun = this.ctx.chart.on('script:run', (run) => {
            if (run.id !== handle.id) return;
            for (const w of run.warnings ?? []) this.log('warn', `${t('Engine warning', 'Aviso del motor')}${w.method ? ` (${w.method})` : ''}: ${w.message}`);
        });
        this.errorSub = () => {
            offErr();
            offRun();
        };
    }

    private async gate(source: string): Promise<boolean> {
        const problem = modeProblem(source, this.doc.language);
        if (problem) {
            this.reportError(t('Cannot run', 'No se puede ejecutar'), problem);
            return false;
        }
        if (this.doc.language === 'pinets-js' && !(await ensureConsent(this.ctx.host, source, parseMeta(source).title))) {
            this.log('warn', t('Execution cancelled: JavaScript permission was not granted.', 'Ejecución cancelada: no se dio permiso para ejecutar JavaScript.'));
            return false;
        }
        return true;
    }

    async run(): Promise<void> {
        if (this.linked()) return this.updateLinked();
        return this.addNew();
    }

    async addNew(): Promise<void> {
        const source = this.source();
        this.clearMarkers();
        if (!(await this.gate(source))) return;
        const title = parseMeta(source).title;
        this.log('info', t(`Running "${title}" (${LANGUAGE_LABEL[this.doc.language]})...`, `Ejecutando «${title}» (${LANGUAGE_LABEL[this.doc.language]})…`));
        const t0 = performance.now();
        const res = await addScript(this.ctx.chart, source, { language: this.doc.language, libId: this.doc.libId });
        if (!res.ok || !res.handle) {
            this.reportError(t('Error', 'Error'), res.error ?? t('unknown', 'desconocido'));
            return;
        }
        this.lastError = null;
        this.doc.linkedId = res.handle.id;
        this.watch(res.handle);
        this.persistDoc();
        this.paintHeader();
        this.ctx.stateChanged();
        this.log('ok', t(`"${title}" added to chart in ${Math.round(performance.now() - t0)} ms.`, `«${title}» agregado al gráfico en ${Math.round(performance.now() - t0)} ms.`));
        this.logDataNotes(source);
    }

    private logDataNotes(source: string): void {
        const missing = dataWarning(source);
        if (missing) this.log('warn', missing);
        const approx = macroNote(source, true);
        if (approx) this.log('info', approx);
    }

    async updateLinked(): Promise<void> {
        const handle = this.linked();
        if (!handle) {
            this.log('warn', t('No linked indicator on this chart. Use "Run" or "Add to chart".', 'No hay un indicador vinculado en este gráfico. Usa «Ejecutar» o «Agregar al gráfico».'));
            return;
        }
        if ((handle.language ?? 'pine') !== this.doc.language) {
            this.log('warn', t(`Linked indicator runs in "${LANGUAGE_LABEL[(handle.language as ScriptLanguage) ?? 'pine']}" mode. Add it as a new instance to switch modes.`, `El indicador vinculado corre en modo «${LANGUAGE_LABEL[(handle.language as ScriptLanguage) ?? 'pine']}». Para cambiar de modo, agrégalo como instancia nueva.`));
            return;
        }
        const source = this.source();
        this.clearMarkers();
        if (!(await this.gate(source))) return;
        this.log('info', t('Updating linked indicator...', 'Actualizando el indicador vinculado…'));
        const res = await updateScript(handle, source);
        if (!res.ok) {
            this.reportError(t('Update error (previous version still running)', 'Error al actualizar (sigue corriendo la versión anterior)'), res.error ?? t('unknown', 'desconocido'));
            return;
        }
        this.lastError = null;
        this.ctx.stateChanged();
        this.paintHeader();
        this.log('ok', t(`Indicator "${parseMeta(source).title}" updated.`, `Indicador «${parseMeta(source).title}» actualizado.`));
        this.logDataNotes(source);
    }

    removeLinked(): void {
        const handle = this.linked();
        if (!handle) {
            this.log('warn', t('No linked indicator on this chart.', 'No hay un indicador vinculado en este gráfico.'));
            return;
        }
        handle.remove();
        this.doc.linkedId = undefined;
        this.errorSub?.();
        this.persistDoc();
        this.paintHeader();
        this.ctx.stateChanged();
        this.log('ok', t('Indicator removed from chart.', 'Indicador eliminado del gráfico.'));
    }

    stop(): void {
        const langMode = this.doc.language;
        const n = stopScripts(langMode, t('Execution stopped by user.', 'Ejecución detenida por el usuario.'));
        const linked = this.linked();
        if (linked) linked.setVisible(false);
        for (const hnd of appScripts(this.ctx.chart)) {
            if (hnd.id === linked?.id || (hnd.language ?? 'pine') !== langMode || !hnd.visible) continue;
            hnd.setVisible(false);
            hnd.setVisible(true);
        }
        this.log(
            n ? 'ok' : 'info',
            n
                ? t(`Execution stopped (${LANGUAGE_LABEL[langMode]}). Linked indicator is hidden; show it again or click "Run".`, `Ejecución detenida (${LANGUAGE_LABEL[langMode]}). El indicador vinculado quedó oculto; vuelve a mostrarlo o pulsa «Ejecutar».`)
                : t('No active executions in this mode.', 'No había ejecuciones activas en este modo.'),
        );
    }

    async newDoc(language?: ScriptLanguage): Promise<void> {
        if (!(await this.confirmDiscard())) return;
        const langMode = language ?? this.doc.language;
        this.loadDoc({ name: langMode === 'pine' ? t('My indicator', 'Mi indicador') : t('My JS indicator', 'Mi indicador JS'), language: langMode, source: langMode === 'pine' ? BLANK_PINE : BLANK_JS });
        this.log('info', t('New script.', 'Script nuevo.'));
    }

    async openFromLibrary(): Promise<void> {
        const pick = await pickDialog(this.ctx.host, t('Open from My Indicators', 'Abrir de «Mis indicadores»'), lib.scripts(), (s) => ({
            label: `${s.favorite ? '★ ' : ''}${s.name}`,
            detail: `${LANGUAGE_LABEL[s.language]} · ${s.category} · ${fmtDate(s.updatedAt)}`,
        }));
        if (pick) await this.openLibraryScript(pick.id);
    }

    async openLibraryScript(id: string, linkedId?: string): Promise<void> {
        const s = lib.getScript(id);
        if (!s) return;
        if (this.doc.libId !== id && !(await this.confirmDiscard())) return;
        this.loadDoc({ libId: s.id, name: s.name, language: s.language, source: s.source, linkedId });
        this.log('info', `${t('Opened', 'Abierto')} "${s.name}".`);
    }

    async openIndicator(handle: { id: string; source?: string; language?: string; title: string }): Promise<void> {
        if (!handle.source) return;
        if (!(await this.confirmDiscard())) return;
        const libId = libraryIdOf(handle.id);
        const libScript = libId ? lib.getScript(libId) : undefined;
        this.loadDoc({
            libId: libScript?.id,
            name: libScript?.name ?? parseMeta(handle.source).title,
            language: handle.language === 'pinets-js' ? 'pinets-js' : 'pine',
            source: handle.source,
            linkedId: handle.id,
        });
        this.log('info', t(`Editing code of "${parseMeta(handle.source).title}" (linked to chart).`, `Editando el código de «${parseMeta(handle.source).title}» (vinculado al gráfico).`));
    }

    async saveToLibrary(): Promise<void> {
        const source = this.source();
        if (this.doc.libId && lib.getScript(this.doc.libId)) {
            lib.updateScript(this.doc.libId, { source, language: this.doc.language, name: this.doc.name });
        } else {
            const defName = this.doc.name === 'My indicator' || this.doc.name === 'Mi indicador' ? parseMeta(source).title : this.doc.name;
            const name = await promptDialog(this.ctx.host, t('Save to My Indicators', 'Guardar en «Mis indicadores»'), t('Name', 'Nombre'), defName);
            if (!name) return;
            const s = lib.createScript({ name, source, language: this.doc.language, category: parseMeta(source).kind === 'strategy' ? 'Strategies' : 'Other' });
            this.doc.libId = s.id;
            this.doc.name = s.name;
        }
        this.savedSource = source;
        this.persistDoc();
        this.paintHeader();
        this.log('ok', t(`Saved to My Indicators as "${this.doc.name}".`, `Guardado en «Mis indicadores» como «${this.doc.name}».`));
        this.ctx.toast(`${t('Saved', 'Guardado')}: ${this.doc.name}`, 'success');
    }

    async duplicate(): Promise<void> {
        const name = await promptDialog(this.ctx.host, t('Duplicate script', 'Duplicar script'), t('Copy name', 'Nombre de la copia'), `${this.doc.name} (${t('copy', 'copia')})`);
        if (!name) return;
        const s = lib.createScript({ name, source: this.source(), language: this.doc.language });
        this.loadDoc({ libId: s.id, name: s.name, language: s.language, source: s.source });
        this.log('ok', `${t('Copy created', 'Copia creada')}: "${s.name}".`);
    }

    async rename(): Promise<void> {
        const name = await promptDialog(this.ctx.host, t('Rename script', 'Renombrar script'), t('Name', 'Nombre'), this.doc.name);
        if (!name) return;
        this.doc.name = name;
        if (this.doc.libId) lib.updateScript(this.doc.libId, { name });
        this.persistDoc();
        this.paintHeader();
        this.log('ok', `${t('Renamed to', 'Renombrado a')} "${name}".`);
    }

    async importFiles(): Promise<void> {
        const files = await pickFile('.pine,.txt,.js,.ts', true);
        let last: lib.LibraryScript | null = null;
        for (const f of files) {
            if (f.size > 2_000_000) {
                this.log('error', t(`"${f.name}" is too large (max 2 MB).`, `«${f.name}» es demasiado grande (máx. 2 MB).`));
                continue;
            }
            const source = await f.text();
            const language = lib.languageOfFile(f.name, source);
            last = lib.createScript({ name: f.name.replace(/\.(pine|txt|js|ts)$/i, ''), source, language });
            this.log('ok', `${t('Imported', 'Importado')} "${f.name}" (${LANGUAGE_LABEL[language]}).`);
        }
        if (last) await this.openLibraryScript(last.id);
    }

    exportFile(): void {
        downloadText(lib.safeFileName(this.doc.name) + lib.fileExtension(this.doc.language), this.source());
        this.log('ok', t('File exported.', 'Archivo exportado.'));
    }

    async adaptWithAi(): Promise<void> {
        const ok = await copyAiPrompt(this.source(), this.lastError);
        if (ok) {
            this.log('ok', t('Prompt "Adapt with AI" copied to clipboard (includes PineTS version, error and code). Paste it in ChatGPT or Claude.', 'Prompt «Adaptar con IA» copiado al portapapeles (incluye versión de PineTS, error y código). Pégalo en ChatGPT o Claude.'));
            this.ctx.toast(t('Prompt copied to clipboard', 'Prompt copiado al portapapeles'), 'success');
        } else {
            this.log('error', t('Could not copy to clipboard.', 'No se pudo copiar al portapapeles.'));
        }
    }
}

let current: PineEditor | null = null;
export const editor = (): PineEditor | null => current;

export function registerEditor(): void {
    registerWidgetAttachment({
        id: 'oc.editor',
        mount(ctx) {
            current = new PineEditor(ctx);
            if (load<boolean>('editorOpen', false)) setTimeout(() => current?.open(), 0);
            return () => {
                current?.close();
                current = null;
            };
        },
    });
    registerWidgetAction({
        id: 'oc.editor',
        target: 'topbar',
        align: 'left',
        icon: 'oc-code',
        label: t('Pine Editor', 'Editor Pine'),
        run: () => current?.toggle(),
    });
    registerLegendAction({
        id: 'oc.edit-code',
        icon: 'oc-code',
        tooltip: t('Edit code', 'Editar código'),
        order: -10,
        when: (ind) => typeof ind.source === 'string',
        run: (_ctx, ind) => void current?.openIndicator(ind),
    });
}
