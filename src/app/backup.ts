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
    
    // AQUÍ ESTÁ EL TRUCO: capturamos el objeto completo del motor de gráficos Vela
    let wsState: unknown = null;
    try {
        const ws = workspace();
        if (ws && typeof (ws as any).getState === 'function') {
            wsState = (ws as any).getState();
        }
    } catch { /* skip */ }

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
    
    // Restaurar datos de la app
    for (const key of appKeys()) if (!NEVER.has(key)) localStorage.removeItem('oc.' + key);
    for (const [key, value] of Object.entries(b.data)) {
        if (NEVER.has(key) || !/^[\w.-]+$/.test(key)) continue;
        localStorage.setItem('oc.' + key, JSON.stringify(value));
    }
    
    // Restaurar el estado de los gráficos de Vela
    if (b.workspace) {
        localStorage.setItem(WORKSPACE_KEY, JSON.stringify(b.workspace));
    }
    return null;
}

const PENDING_KEY = 'oc-pending-boot';
export function scheduleCloudRestore(backup: unknown): void {
    try {
        sessionStorage.setItem(PENDING_KEY, JSON.stringify({ kind: 'import', backup }));
        location.reload();
    } catch { /* ignore */ }
}

// ... (El resto de funciones como importBackup y registerBackup se mantienen igual)
