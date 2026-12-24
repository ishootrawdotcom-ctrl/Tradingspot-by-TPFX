import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { registerWidgetAction, registerWidgetAttachment, type WidgetContext } from '@luxalgo/vela/plugin';
import { Dialog } from '@luxalgo/vela/ui';
import { t } from '../app/i18n';
import { buildBackup } from '../app/backup';
import { appKeys, load } from '../app/storage';
import { btn, h } from '../app/ui';
import { auth, db, googleProvider } from './client';

let currentUser: User | null = null;

async function saveToCloud(user: User): Promise<boolean> {
    try {
        const settings: Record<string, any> = {};
        for (const k of appKeys()) settings[k] = load(k, null);
        await setDoc(doc(db, 'users', user.uid), {
            email: user.email ?? '',
            displayName: user.displayName ?? '',
            updatedAt: serverTimestamp(),
            settings
        });
        return true;
    } catch (err) {
        console.error('[firebase] Error:', err);
        return false;
    }
}

async function loadFromCloud(user: User): Promise<void> {
    try {
        const snap = await getDoc(doc(db, 'users', user.uid));
        if (snap.exists()) {
            const data = snap.data();
            if (data.settings) {
                for (const [k, v] of Object.entries(data.settings)) {
                    localStorage.setItem('oc.' + k, JSON.stringify(v));
                }
            }
        }
    } catch (err) {
        console.error('[firebase] Error load:', err);
    }
}

function updateTopbarButton(host: HTMLElement, user: User | null): void {
    const el = host.querySelector<HTMLElement>('[data-action-id="oc.auth"]');
    if (!el) return;
    el.classList.add('oc-auth-btn');
    el.replaceChildren();

    const activeUser = user || auth.currentUser;
    if (activeUser) {
        if (activeUser.photoURL) {
            el.append(h('img.oc-auth-avatar', { src: activeUser.photoURL, alt: '', referrerpolicy: 'no-referrer' }));
        }
        const name = activeUser.displayName?.split(' ')[0] || activeUser.email?.split('@')[0] || 'Trader';
        el.append(h('span', { text: name }));
    } else {
        el.append(h('span', { text: t('Sign in', 'Iniciar sesión') }));
    }
}

function openAuthDialog(ctx: WidgetContext): void {
    const user = auth.currentUser || currentUser;
    const body = h('div.oc-form');
    const dlg: Dialog = new Dialog({ title: user ? t('Account', 'Cuenta') : t('Sign In', 'Iniciar sesión'), content: body, host: ctx.host });
    
    if (user) {
        body.append(h('p', { text: t('Cloud sync is active.', 'Sincronización en la nube activa.') }));
        const outBtn = btn(t('Sign out', 'Cerrar sesión'), {
            cls: 'oc-btn-danger',
            onClick: async () => {
                await signOut(auth);
                currentUser = null;
                updateTopbarButton(ctx.host, null);
                dlg.hide();
                location.reload();
            }
        });
        body.append(outBtn);
    } else {
        const googleBtn = h('button.oc-btn.oc-btn-primary.oc-google-btn', { type: 'button' });
        googleBtn.innerHTML = `<span>${t('Continue with Google', 'Continuar con Google')}</span>`;
        googleBtn.onclick = async () => {
            await signInWithPopup(auth, googleProvider);
            dlg.hide();
            location.reload();
        };
        body.append(googleBtn);
    }
    dlg.show();
}

export function registerAuth(): void {
    registerWidgetAction({ id: 'oc.auth', target: 'topbar', label: 'Login', run: (ctx) => openAuthDialog(ctx) });
    registerWidgetAttachment({
        id: 'oc.auth',
        mount(ctx) {
            const unsub = onAuthStateChanged(auth, (user) => {
                currentUser = user;
                updateTopbarButton(ctx.host, user);
            });
            updateTopbarButton(ctx.host, auth.currentUser);
            return () => unsub();
        },
    });
}
