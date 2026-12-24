import { registerWidgetAction, type WidgetContext } from '@luxalgo/vela/plugin';
import { Dialog } from '@luxalgo/vela/ui';
import { VERSIONS, workspace } from './app';
import { t } from './i18n';
import { appKeys, downloadText, pickFile, WORKSPACE_KEY } from './storage';
import { confirmDialog, h } from './ui';

const NEVER = new Set(['jsConsent']);

export interface BackupFile {
    app: 'tradingspot-by-tpfx';
    kind: 'backup';
    version: 1;
    exportedAt: string;
    appVersion: string;
    workspace: unknown;
    data: Record<string, unknown>;
}

export function buildBackup(): BackupFile {
    const data: Record<string, unknown> = {};
    for (const key of appKeys()) {
        if (NEVER.has(key)) continue;
        try {
            data[key] = JSON.parse(localStorage.getItem('oc.' + key) ?? 'null');
        } catch { /* skip */ }
    }
    
    let wsState: unknown = null;
    try {
        const ws = workspace();
        if (ws && typeof (ws as any).getState === 'function') {
            wsState = (ws as any).getState();
        }
    } catch { /* fallback */ }
    if (!wsState) {
        try {
            const rawWs = localStorage.getItem(WORKSPACE_KEY);
            if (rawWs) wsState = JSON.parse(rawWs);
        } catch { /* fallback */ }
    }

    return {
        app: 'tradingspot-by-tpfx',
        kind: 'backup',
        version: 1,
        exportedAt: new Date().toISOString(),
        appVersion: VERSIONS.app,
        workspace: wsState,
        data,
    };
}

export function exportBackup(): void {
    downloadText(`tradingspot-backup-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`, JSON.stringify(buildBackup(), null, 2), 'application/json');
}

export function validateBackup(raw: unknown): string | null {
    const b = raw as Partial<BackupFile> | null;
    if (!b || b.app !== 'tradingspot-by-tpfx' || b.kind !== 'backup') {
        return t('This file is not a Tradingspot by TPFX backup.', 'El archivo no es una copia de seguridad de Tradingspot by TPFX.');
    }
    return null;
}

export function applyBackup(raw: unknown): string | null {
    const error = validateBackup(raw);
    if (error) return error;
    const b = raw as BackupFile;
    for (const key of appKeys()) if (!NEVER.has(key)) localStorage.removeItem('oc.' + key);
    for (const [key, value] of Object.entries(b.data)) {
        if (NEVER.has(key) || !/^[\w.-]+$/.test(key)) continue;
        localStorage.setItem('oc.' + key, JSON.stringify(value));
    }
    if (b.workspace) {
        localStorage.setItem(WORKSPACE_KEY, JSON.stringify(b.workspace));
    }
    return null;
}

const PENDING_KEY = 'oc-pending-boot';
type BootAction = { kind: 'import'; backup: unknown } | { kind: 'reset' };

export function scheduleCloudRestore(backup: unknown): void {
    try {
        sessionStorage.setItem(PENDING_KEY, JSON.stringify({ kind: 'import', backup }));
        location.reload();
    } catch { /* ignore */ }
}

function scheduleBootAction(action: BootAction, ctx: WidgetContext): void {
    try {
        sessionStorage.setItem(PENDING_KEY, JSON.stringify(action));
        location.reload();
    } catch {
        ctx.toast(t('Could not prepare operation.', 'No se pudo preparar la operación.'), 'error');
    }
}

export function runPendingBootAction(): { message: string; kind: 'success' | 'error' } | null {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(PENDING_KEY);
    try {
        const action = JSON.parse(raw) as BootAction;
        if (action.kind === 'reset') {
            for (const key of appKeys()) localStorage.removeItem('oc.' + key);
            localStorage.removeItem(WORKSPACE_KEY);
            return { message: t('Settings reset.', 'Configuración restablecida.'), kind: 'success' };
        }
        if (action.kind === 'import') {
            const error = applyBackup(action.backup);
            return error ? { message: error, kind: 'error' } : { message: t('Backup imported.', 'Copia de seguridad importada.'), kind: 'success' };
        }
    } catch { /* ignore */ }
    return { message: t('Could not apply operation.', 'No se pudo aplicar la operación.'), kind: 'error' };
}

export async function importBackup(ctx: WidgetContext): Promise<void> {
    const [file] = await pickFile('.json,application/json');
    if (!file) return;
    let parsed: unknown;
    try {
        parsed = JSON.parse(await file.text());
    } catch {
        ctx.toast(t('Invalid JSON', 'El archivo no es un JSON válido'), 'error');
        return;
    }
    const error = validateBackup(parsed);
    if (error) {
        ctx.toast(error, 'error');
        return;
    }
    if (await confirmDialog(ctx.host, t('Import backup', 'Importar copia de seguridad'), t('Restore settings and reload?', '¿Restaurar configuración y recargar?'), t('Import', 'Importar'), true)) {
        scheduleBootAction({ kind: 'import', backup: parsed }, ctx);
    }
}

export function registerBackup(): void {
    registerWidgetAction({
        id: 'oc.backup',
        target: 'topbar',
        icon: 'oc-backup',
        iconOnly: true,
        label: t('Backup (export / import)', 'Copia de seguridad (exportar / importar)'),
        run: (ctx) => {
            const exportBtn = h('button.oc-btn.oc-btn-primary', { type: 'button', text: t('Export', 'Exportar') });
            const importBtn = h('button.oc-btn', { type: 'button', text: t('Import', 'Importar') });
            const body = h('div.oc-form', {}, h('p', { text: t('Manage your chart settings.', 'Gestiona la configuración de tus gráficos.') }), exportBtn, importBtn);
            const dlg: Dialog = new Dialog({ title: t('Backup', 'Copia de seguridad'), content: body, host: ctx.host, closeOnBackdrop: true, onOpenChange: (o) => !o && setTimeout(() => dlg.destroy(), 300) });
            exportBtn.onclick = () => exportBackup();
            importBtn.onclick = () => { dlg.hide(); void importBackup(ctx); };
            dlg.show();
        },
    });
}
