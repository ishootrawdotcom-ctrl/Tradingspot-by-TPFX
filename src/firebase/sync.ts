import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { registerWidgetAction, registerWidgetAttachment, type WidgetContext } from '@luxalgo/vela/plugin';
import { Dialog } from '@luxalgo/vela/ui';
import { t } from '../app/i18n';
import { buildBackup, scheduleCloudRestore, validateBackup } from '../app/backup';
import { btn, h, icon } from '../app/ui';
import { auth, db, googleProvider } from './client';

const GUEST_KEY = 'oc.guestChoice';
const CLOUD_APPLIED_KEY = 'oc-cloud-applied';

let currentUser: User | null = null;
let syncTimer = 0;

async function saveToCloud(user: User, silent = true): Promise<boolean> {
    try {
        const backup = buildBackup();
        await setDoc(doc(db, 'users', user.uid), {
            email: user.email ?? '',
            displayName: user.displayName ?? '',
            updatedAt: serverTimestamp(),
            backup,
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
        if (!snap.exists()) return;
        const raw = snap.data()?.backup;
        if (!raw || validateBackup(raw) !== null) return;
        if (sessionStorage.getItem(CLOUD_APPLIED_KEY) === user.uid) return;
        sessionStorage.setItem(CLOUD_APPLIED_KEY, user.uid);
        scheduleCloudRestore(raw);
    } catch (err) {
        console.error('[firebase] Error:', err);
    }
}

function updateTopbarButton(host: HTMLElement, user: User | null): void {
    const el = host.querySelector<HTMLElement>('[data-action-id="oc.auth"]');
    if (!el) return;
    el.classList.add('oc-auth-btn');
    el.replaceChildren();
    if (user) {
        if (user.photoURL) el.append(h('img.oc-auth-avatar', { src: user.photoURL, alt: '', referrerpolicy: 'no-referrer' }));
        el.append(h('span', { text: user.displayName?.split(' ')[0] || 'Trader' }));
    } else {
        el.append(h('span', { text: t('Sign in', 'Iniciar sesión') }));
    }
}

function openAuthDialog(ctx: WidgetContext): void {
    const user = auth.currentUser || currentUser;
    const body = h('div.oc-form');
    const dlg: Dialog = new Dialog({ title: user ? t('Account', 'Cuenta') : t('Sign In', 'Iniciar sesión'), content: body, host: ctx.host });
    if (user) {
        body.append(h('p', { text: t('Cloud sync is active.', 'Sincronización activa.') }));
        body.append(btn(t('Sync now', 'Sincronizar ahora'), { cls: 'oc-btn-primary', onClick: () => saveToCloud(user, false) }));
        body.append(btn(t('Sign out', 'Cerrar sesión'), { cls: 'oc-btn-danger', onClick: () => { signOut(auth); dlg.hide(); } }));
    } else {
        const googleBtn = h('button.oc-btn.oc-btn-primary.oc-google-btn', { type: 'button' });
        googleBtn.innerHTML = `<span>${t('Continue with Google', 'Continuar con Google')}</span>`;
        googleBtn.onclick = async () => { await signInWithPopup(auth, googleProvider); dlg.hide(); };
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
