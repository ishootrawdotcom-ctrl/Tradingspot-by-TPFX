import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { registerWidgetAction, registerWidgetAttachment, type WidgetContext } from '@luxalgo/vela/plugin';
import { Dialog } from '@luxalgo/vela/ui';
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
    if (user) {
        if (user.photoURL) el.append(h('img.oc-auth-avatar', { src: user.photoURL, alt: '', referrerpolicy: 'no-referrer' }));
        el.append(h('span', { text: user.displayName?.split(' ')[0] || 'Trader' }));
    } else {
        el.append(h('span', { text: 'Login' }));
    }
}

function openAuthDialog(ctx: WidgetContext): void {
    const user = auth.currentUser || currentUser;
    const body = h('div.oc-form', { style: 'padding: 10px;' });
    const dlg: Dialog = new Dialog({ title: user ? 'Account' : 'Login', content: body, host: ctx.host });
    
    if (user) {
        body.append(h('p', { text: 'Cloud sync is active.' }));
        const syncBtn = btn('Sync now', { cls: 'oc-btn-primary', onClick: async () => { await saveToCloud(user, false); ctx.toast('Synced!', 'success'); } });
        const outBtn = btn('Sign out', { cls: 'oc-btn-danger', onClick: () => { signOut(auth); dlg.hide(); location.reload(); } });
        body.append(h('div', { style: 'display: flex; gap: 10px; margin-top: 10px;' }, syncBtn, outBtn));
    } else {
        const googleBtn = btn('Continue with Google', { cls: 'oc-btn-primary', onClick: async () => { await signInWithPopup(auth, googleProvider); dlg.hide(); location.reload(); } });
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
