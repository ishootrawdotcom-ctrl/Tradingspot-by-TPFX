import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { registerWidgetAction, registerWidgetAttachment, type WidgetContext } from '@luxalgo/vela/plugin';
import { Dialog } from '@luxalgo/vela/ui';
import { workspace } from '../app/app';
import { buildBackup, scheduleCloudRestore, validateBackup } from '../app/backup';
import { t } from '../app/i18n';
import { btn, h, icon } from '../app/ui';
import { auth, db, googleProvider } from './client';

const GUEST_KEY = 'oc.guestChoice';
const CLOUD_APPLIED_KEY = 'oc-cloud-applied';

let currentUser: User | null = null;
let lastSavedHash = '';
let syncTimer = 0;

function payloadHash(obj: unknown): string {
    try {
        return JSON.stringify(obj);
    } catch {
        return '';
    }
}

async function saveToCloud(user: User, silent = true): Promise<boolean> {
    try {
        const backup = JSON.parse(JSON.stringify(buildBackup()));
        const hash = payloadHash({ w: backup.workspace, d: backup.data });
        if (silent && hash && hash === lastSavedHash) return true;
        await setDoc(doc(db, 'users', user.uid), {
            email: user.email ?? '',
            displayName: user.displayName ?? '',
            updatedAt: serverTimestamp(),
            backup,
        });
        lastSavedHash = hash;
        return true;
    } catch (err) {
        console.warn('[firebase] cloud save failed', err);
        if (!silent) {
            workspace()?.toast(t('Could not sync to cloud. Check your connection.', 'No se pudo sincronizar con la nube. Revisa tu conexión.'), 'error');
        }
        return false;
    }
}

async function loadFromCloud(user: User): Promise<void> {
    try {
        const snap = await getDoc(doc(db, 'users', user.uid));
        if (!snap.exists()) {
            await saveToCloud(user, false);
            return;
        }
        const raw = snap.data()?.backup;
        if (!raw || validateBackup(raw) !== null) return;
        const hash = payloadHash({ w: raw.workspace, d: raw.data });
        const local = buildBackup();
        const localHash = payloadHash({ w: local.workspace, d: local.data });
        lastSavedHash = hash;
        if (hash !== localHash && sessionStorage.getItem(CLOUD_APPLIED_KEY) !== user.uid) {
            sessionStorage.setItem(CLOUD_APPLIED_KEY, user.uid);
            scheduleCloudRestore(raw);
        }
    } catch (err) {
        console.warn('[firebase] cloud load failed', err);
    }
}

function updateTopbarButton(host: HTMLElement): void {
    const el = host.querySelector<HTMLElement>('[data-action-id="oc.auth"]');
    if (!el) return;
    el.classList.add('oc-auth-btn');
    el.replaceChildren();

    // Verificación robusta del usuario actual (auth.currentUser o variable global)
    const activeUser = auth.currentUser || currentUser;

    if (activeUser) {
        if (activeUser.photoURL) {
            el.append(h('img.oc-auth-avatar', { src: activeUser.photoURL, alt: '', referrerpolicy: 'no-referrer' }));
        }
        const name = activeUser.displayName?.split(' ')[0] || activeUser.email?.split('@')[0] || 'Account';
        el.append(h('span', { text: name }));
        el.title = t(`Signed in as ${activeUser.email ?? name} (Cloud sync active)`, `Sesión iniciada: ${activeUser.email ?? name} (Guardado en la nube activo)`);
    } else {
        el.append(h('span', { text: t('Sign in', 'Iniciar sesión') }));
        el.title = t('Sign in with Google to save your charts in the cloud', 'Inicia sesión con Google para guardar tus gráficos en la nube');
    }
}

const GOOGLE_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path fill="#EA4335" d="M12 5c1.6 0 3 .6 4.1 1.6l3.1-3.1C17.3 1.7 14.8 1 12 1 7.4 1 3.5 3.6 1.6 7.4l3.7 2.8C6.2 7.2 8.9 5 12 5z"/><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.7-2.4 3.6l3.7 2.9c2.2-2 3.7-5 3.7-8.7z"/><path fill="#FBBC05" d="M5.3 14.8c-.2-.8-.4-1.8-.4-2.8s.2-2 .4-2.8L1.6 6.4C.6 8.1 0 10 0 12s.6 3.9 1.6 5.6l3.7-2.8z"/><path fill="#34A853" d="M12 23c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3.1 0-5.8-2.1-6.7-5l-3.7 2.8C3.5 20.4 7.4 23 12 23z"/></svg>`;

function openAuthDialog(ctx: WidgetContext): void {
    const activeUser = auth.currentUser || currentUser;
    const body = h('div.oc-form');
    const dlg: Dialog = new Dialog({
        title: activeUser ? t('Your Account', 'Tu cuenta') : t('Tradingspot by TPFX', 'Tradingspot by TPFX'),
        content: body,
        host: ctx.host,
        closeOnBackdrop: true,
        onOpenChange: (o) => !o && setTimeout(() => dlg.destroy(), 300),
    });

    if (activeUser) {
        const u = activeUser;
        const head = h(
            'div.oc-auth-card',
            {},
            u.photoURL ? h('img.oc-auth-avatar-lg', { src: u.photoURL, alt: '', referrerpolicy: 'no-referrer' }) : null,
            h('div', {}, h('b', { text: u.displayName || 'Trader' }), h('div.oc-muted', { text: u.email || '' })),
        );
        const statusNote = h('p.oc-muted', {
            text: t(
                'Cloud sync is active. Your charts, drawings, indicators, scripts and watchlists are saved automatically to your Google account.',
                'La sincronización en la nube está activa. Tus gráficos, dibujos, indicadores, scripts y listas se guardan automáticamente en tu cuenta de Google.',
            ),
        });
        const syncBtn = btn(t('Sync to cloud now', 'Sincronizar ahora'), {
            text: t('Sync now', 'Sincronizar ahora'),
            cls: 'oc-btn-primary',
            onClick: async () => {
                const ok = await saveToCloud(u, false);
                if (ok) ctx.toast(t('Synced to cloud', 'Sincronizado en la nube'), 'success');
            },
        });
        const outBtn = btn(t('Sign out', 'Cerrar sesión'), {
            text: t('Sign out', 'Cerrar sesión'),
            cls: 'oc-btn-danger',
            onClick: async () => {
                await signOut(auth);
                currentUser = null;
                sessionStorage.removeItem(CLOUD_APPLIED_KEY);
                updateTopbarButton(ctx.host);
                dlg.hide();
                ctx.toast(t('Signed out. Switched to Guest Mode.', 'Sesión cerrada. Estás en Modo Invitado.'), 'info');
            },
        });
        body.append(head, statusNote, h('div.oc-row', {}, syncBtn, outBtn));
    } else {
        const intro = h('p', {
            text: t(
                'Sign in with Google to save your charts, drawings, Pine scripts, indicators and watchlists in the cloud across all your devices.',
                'Inicia sesión con Google para guardar tus gráficos, dibujos, scripts Pine, indicadores y listas en la nube en todos tus dispositivos.',
            ),
        });
        const googleBtn = h('button.oc-btn.oc-btn-primary.oc-google-btn', { type: 'button' });
        googleBtn.innerHTML = `${GOOGLE_SVG}<span>${t('Continue with Google', 'Continuar con Google')}</span>`;
        googleBtn.onclick = async () => {
            try {
                const res = await signInWithPopup(auth, googleProvider);
                currentUser = res.user;
                localStorage.removeItem(GUEST_KEY);
                updateTopbarButton(ctx.host);
                dlg.hide();
                ctx.toast(`${t('Welcome', 'Bienvenido')}, ${res.user.displayName ?? res.user.email ?? ''}`, 'success');
                await loadFromCloud(res.user);
            } catch (err) {
                const msg = err instanceof Error ? err.message : String(err);
                if (!/popup-closed-by-user|cancelled/i.test(msg)) {
                    ctx.toast(`${t('Sign-in error', 'Error al iniciar sesión')}: ${msg}`, 'error');
                }
            }
        };

        const warn = h(
            'div.oc-note.oc-guest-warn',
            {},
            icon('oc-alert'),
            h('span', {
                text: t(
                    'Guest Mode warning: Your charts, drawings, scripts and watchlists are only stored locally in this browser and will NOT be saved to the cloud.',
                    'Aviso de Modo Invitado: Tus gráficos, dibujos, scripts y listas solo se guardan en este navegador y NO se guardarán en la nube.',
                ),
            }),
        );
        const guestBtn = btn(t('Continue as Guest', 'Continuar como invitado'), {
            text: t('Continue as Guest', 'Continuar como invitado'),
            onClick: () => {
                localStorage.setItem(GUEST_KEY, '1');
                dlg.hide();
                ctx.toast(t('Guest Mode: data is not saved to the cloud.', 'Modo Invitado: tus datos no se guardan en la nube.'), 'info');
            },
        });
        body.append(intro, googleBtn, warn, guestBtn);
    }
    dlg.show();
}

export function registerAuth(): void {
    registerWidgetAction({
        id: 'oc.auth',
        target: 'topbar',
        label: t('Sign in', 'Iniciar sesión'),
        order: 90,
        run: (ctx) => openAuthDialog(ctx),
    });

    registerWidgetAttachment({
        id: 'oc.auth',
        mount(ctx) {
            let promptShown = false;
            
            // Forzar actualización inmediata si Firebase ya tiene un usuario en memoria
            if (auth.currentUser) {
                currentUser = auth.currentUser;
                updateTopbarButton(ctx.host);
            }

            const unsub = onAuthStateChanged(auth, (user) => {
                currentUser = user;
                updateTopbarButton(ctx.host);
                if (user) {
                    void loadFromCloud(user);
                } else if (!promptShown && !localStorage.getItem(GUEST_KEY)) {
                    promptShown = true;
                    setTimeout(() => {
                        if (!auth.currentUser && !currentUser && !localStorage.getItem(GUEST_KEY)) openAuthDialog(ctx);
                    }, 800);
                }
            });

            const scheduleSave = (): void => {
                const u = auth.currentUser || currentUser;
                if (!u) return;
                window.clearTimeout(syncTimer);
                syncTimer = window.setTimeout(() => void saveToCloud(u, true), 4000);
            };
            const periodic = window.setInterval(() => {
                const u = auth.currentUser || currentUser;
                if (u) void saveToCloud(u, true);
            }, 20_000);
            const onHide = (): void => {
                const u = auth.currentUser || currentUser;
                if (u) void saveToCloud(u, true);
            };
            window.addEventListener('storage', scheduleSave);
            window.addEventListener('pagehide', onHide);
            updateTopbarButton(ctx.host);

            return () => {
                unsub();
                window.clearTimeout(syncTimer);
                window.clearInterval(periodic);
                window.removeEventListener('storage', scheduleSave);
                window.removeEventListener('pagehide', onHide);
            };
        },
    });
}
