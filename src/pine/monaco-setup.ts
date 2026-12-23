import type * as Monaco from 'monaco-editor';
import { lang } from '../app/i18n';
import { defineEditorThemes, registerPineLanguage } from './pine-language';

export async function setupMonaco(): Promise<typeof Monaco> {
    if (lang() === 'es') {
        await import('monaco-editor/nls/lang/es');
    }
    const monaco = await import('monaco-editor');
    const [{ default: EditorWorker }, { default: TsWorker }] = await Promise.all([
        import('monaco-editor/editor/editor.worker?worker'),
        import('monaco-editor/language/typescript/ts.worker?worker'),
    ]);
    (self as unknown as { MonacoEnvironment: Monaco.Environment }).MonacoEnvironment = {
        getWorker(_id: string, label: string) {
            return label === 'typescript' || label === 'javascript' ? new TsWorker() : new EditorWorker();
        },
    };
    registerPineLanguage(monaco);
    defineEditorThemes(monaco);
    return monaco;
}
