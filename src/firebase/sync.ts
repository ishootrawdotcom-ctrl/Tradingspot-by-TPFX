import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { registerWidgetAction, registerWidgetAttachment, type WidgetContext } from '@luxalgo/vela/plugin';
import { Dialog } from '@luxalgo/vela/ui';
import { t } from '../app/i18n';
import { buildBackup } from '../app/backup';
import { appKeys, load } from '../app/storage';
import { btn, h, icon } from '../app/ui';
import { auth, db, googleProvider } from './client';

const GUEST_KEY = 'oc.guestChoice';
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
        el.title = t(`Signed in as ${activeUser.email ?? name}`, `Sesión iniciada: ${activeUser.email ?? name}`);
    } else {
        el.append(h('span', { text: t('Sign in', 'Iniciar sesión') }));
        el.title = t('Sign in with Google', 'Iniciar sesión con Google');
    }
}

const GOOGLE_SVG = `<svg width="16" height="16" viewBox="0 0 24 24"><path fill="#EA4335" d="M12 5c1.6 0 3 .6 4.1 1.6l3.1-3.1C17.3 1.7 14.8 1 12 1 7.4 1 3.5 3.6 1.6 7.4l3.7 2.8C6.2 7.2 8.9 5 12 5z"/><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.7-2.4 3.6l3.7 2.9c2.2-2 3.7-5 3.7-8.7z"/><path fill="#FBBC05" d="M5.3 14.8c-.2-.8-.4-1.8-.4-2.8s.2-2 .4-2.8L1.6 6.4C.6 8.1 0 10 0 12s.6 3.9 1.6 5.6l3.7-2.8z"/><path fill="#34A853" d="M12 23c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3.1 0-5.8-2.1-6.7-5l-3.7 2.8C3.5 20.4 7.4 23 12 23z"/></svg>`;

function openAuthDialog(ctx: WidgetContext): void {
    const user = auth.currentUser || currentUser;
    const body = h('div.oc-form');
    const dlg: Dialog = new Dialog({ title: user ? 'Account' : 'Login', content: body, host: ctx.host });
    if (user) {
        body.append(h('p', { text: t('Cloud sync is active.', 'Sincronización activa.') }));
        body.append(btn(t('Sign out', 'Cerrar sesión'), { cls: 'oc-btn-danger', onClick: () => { signOut(auth); dlg.hide(); } }));
    } else {
        const googleBtn = h('button.oc-btn.oc-btn-primary.oc-google-btn', { type: 'button' });
        googleBtn.innerHTML = `${GOOGLE_SVG}<span>${t('Continue with Google', 'Continuar con Google')}</span>`;
        googleBtn.onclick = async () => {
            await signInWithPopup(auth, googleProvider);
            dlg.hide();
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
                if (user) void loadFromCloud(user);
            });
            updateTopbarButton(ctx.host, auth.currentUser);
            return () => unsub();
        },
    });
}
