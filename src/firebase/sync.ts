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
let lastSyncedHash = '';
let syncTimer = 0;

function computeHash(obj: unknown): string {
    try {
        return JSON.stringify(obj);
    } catch {
        return '';
    }
}

/** Sube el respaldo completo a Firestore (incluyendo gráficos, dibujos, ajustes y localStorage) */
async function saveToCloud(user: User, silent = true): Promise<boolean> {
    try {
        const backup = buildBackup();
        const hash = computeHash(backup);
        if (silent && hash && hash === lastSyncedHash) return true;

        await setDoc(doc(db, 'users', user.uid), {
            email: user.email ?? '',
            displayName: user.displayName ?? '',
            updatedAt: serverTimestamp(),
            backup,
        });
        lastSyncedHash = hash;
        return true;
    } catch (err) {
        console.warn('[firebase] Error guardando en la nube:', err);
        return false;
    }
}

/** Descarga el respaldo de Firestore y si hay cambios con lo local, lo restaura */
async function loadFromCloud(user: User): Promise<void> {
    try {
        const snap = await getDoc(doc(db, 'users', user.uid));
        if (!snap.exists()) {
            await saveToCloud(user, false);
            return;
        }
        const raw = snap.data()?.backup;
        if (!raw || validateBackup(raw) !== null) return;

        const cloudHash = computeHash(raw);
        const localBackup = buildBackup();
        const localHash = computeHash(localBackup);

        lastSyncedHash = cloudHash;

        // Si el estado en la nube es diferente al local y no lo hemos aplicado en esta sesión
        if (cloudHash !== localHash && sessionStorage.getItem(CLOUD_APPLIED_KEY) !== user.uid) {
            sessionStorage.setItem(CLOUD_APPLIED_KEY, user.uid);
            console.log('[firebase] Restaurando datos desde la nube...');
            scheduleCloudRestore(raw);
        }
    } catch (err) {
        console.warn('[firebase] Error cargando desde la nube:', err);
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
        el.title = t(`Signed in as ${activeUser.email ?? name} (Cloud sync active)`, `Sesión iniciada: ${activeUser.email ?? name} (Guardado en la nube activo)`);
    } else {
        el.append(h('span', { text: t('Sign in', 'Iniciar sesión') }));
        el.title = t('Sign in with Google to save your charts in the cloud', 'Inicia sesión con Google para guardar tus gráficos en la nube');
    }
}

const GOOGLE_SVG = `<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path fill="#EA4335" d="M12 5c1.6 0 3 .6 4.1 1.6l3.1-3.1C17.3 1.7 14.8 1 12 1 7.4 1 3.5 3.6 1.6 7.4l3.7 2.8C6.2 7.2 8.9 5 12 5z"/><path fill="#4285F4" d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.7-2.4 3.6l3.7 2.9c2.2-2 3.7-5 3.7-8.7z"/><path fill="#FBBC05" d="M5.3 14.8c-.2-.8-.4-1.8-.4-2.8s.2-2 .4-2.8L1.6 6.4C.6 8.1 0 10 0 12s.6 3.9 1.6 5.6l3.7-2.8z"/><path fill="#34A853" d="M12 23c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3.1 0-5.8-2.1-6.7-5l-3.7 2.8C3.5 20.4 7.4 23 12 23z"/></svg>`;

function openAuthDialog(ctx: WidgetContext): void {
    const user = auth.currentUser || currentUser;
    const body = h('div.oc-form');
    const dlg: Dialog = new Dialog({
        title: user ? t('Your Account', 'Tu cuenta') : t('Tradingspot by TPFX', 'Tradingspot by TPFX'),
        content: body,
        host: ctx.host,
        closeOnBackdrop: true,
        onOpenChange: (o) => !o && setTimeout(() => dlg.destroy(), 300),
    });

    if (user) {
        const head = h(
            'div.oc-auth-card',
            {},
            user.photoURL ? h('img.oc-auth-avatar-lg', { src: user.photoURL, alt: '', referrerpolicy: 'no-referrer' }) : null,
            h('div', {}, h('b', { text: user.displayName || 'Trader' }), h('div.oc-muted', { text: user.email || '' })),
        );
        const statusNote = h('p.oc-muted', {
            text: t(
                'Cloud sync is active. Your charts, drawings, indicators, scripts and watchlists are saved automatically to your Google account.',
                'La sincronización en la nube está activa. Tus gráficos, dibujos, indicadores, scripts y listas se guardan automáticamente en tu cuenta de Google.',
            ),
        });
        const syncBtn = btn(t('Sync now', 'Sincronizar ahora'), {
            cls: 'oc-btn-primary',
            onClick: async () => {
                const ok = await saveToCloud(user, false);
                if (ok) ctx.toast(t('Synced to cloud successfully', 'Sincronizado en la nube con éxito'), 'success');
                else ctx.toast(t('Sync failed', 'Error al sincronizar'), 'error');
            },
        });
        const outBtn = btn(t('Sign out', 'Cerrar sesión'), {
            cls: 'oc-btn-danger',
            onClick: async () => {
                await signOut(auth);
                currentUser = null;
                sessionStorage.removeItem(CLOUD_APPLIED_KEY);
                updateTopbarButton(ctx.host, null);
                dlg.hide();
                ctx.toast(t('Signed out.', 'Sesión cerrada.'), 'info');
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
                updateTopbarButton(ctx.host, currentUser);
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
                    'Guest Mode warning: Your data is only stored locally in this browser and will NOT be saved to the cloud.',
                    'Aviso de Modo Invitado: Tus datos solo se guardan en este navegador y NO en la nube.',
                ),
            }),
        );
        const guestBtn = btn(t('Continue as Guest', 'Continuar como invitado'), {
            onClick: () => {
                localStorage.setItem(GUEST_KEY, '1');
                dlg.hide();
                ctx.toast(t('Guest Mode active.', 'Modo Invitado activo.'), 'info');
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

            if (auth.currentUser) {
                currentUser = auth.currentUser;
                updateTopbarButton(ctx.host, auth.currentUser);
            }

            const unsub = onAuthStateChanged(auth, (user) => {
                currentUser = user;
                updateTopbarButton(ctx.host, user);
                if (user) {
                    void loadFromCloud(user);
                } else if (!promptShown && !localStorage.getItem(GUEST_KEY)) {
                    promptShown = true;
                    setTimeout(() => {
                        if (!auth.currentUser && !currentUser && !localStorage.getItem(GUEST_KEY)) {
                            openAuthDialog(ctx);
                        }
                    }, 1000);
                }
            });

            // SGUARDADO AUTOMÁTICO CADA 10 SEGUNDOS SI HAY CAMBIOS
            const scheduleSave = (): void => {
                const u = auth.currentUser || currentUser;
                if (!u) return;
                window.clearTimeout(syncTimer);
                syncTimer = window.setTimeout(() => void saveToCloud(u, true), 3000);
            };

            const periodic = window.setInterval(() => {
                const u = auth.currentUser || currentUser;
                if (u) void saveToCloud(u, true);
            }, 10_000);

            window.addEventListener('storage', scheduleSave);
            updateTopbarButton(ctx.host, auth.currentUser || currentUser);

            return () => {
                unsub();
                window.clearTimeout(syncTimer);
                window.clearInterval(periodic);
                window.removeEventListener('storage', scheduleSave);
            };
        },
    });
}
