import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { registerWidgetAction, registerWidgetAttachment, type WidgetContext } from '@luxalgo/vela/plugin';
import { Dialog } from '@luxalgo/vela/ui';
import { t } from '../app/i18n';
import { buildBackup, scheduleCloudRestore, validateBackup } from '../app/backup';
import { WORKSPACE_KEY } from '../app/storage';
import { btn, h, icon } from '../app/ui';
import { auth, db, googleProvider } from './client';

const GUEST_KEY = 'oc.guestChoice';
const CLOUD_APPLIED_KEY = 'oc-cloud-applied';

let currentUser: User | null = null;
let lastSyncedHash = '';
let syncTimer = 0;

function collectExtraStorage(): Record<string, string> {
    const extra: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || k.startsWith('oc.') || k === WORKSPACE_KEY || k.startsWith('firebase:') || k.startsWith('ally-')) continue;
        const v = localStorage.getItem(k);
        if (v !== null) extra[k] = v;
    }
    return extra;
}

function applyExtraStorage(extra: unknown): void {
    if (!extra || typeof extra !== 'object') return;
    for (const [k, v] of Object.entries(extra as Record<string, unknown>)) {
        if (typeof v === 'string' && !k.startsWith('firebase:') && !k.startsWith('oc.') && k !== WORKSPACE_KEY) {
            localStorage.setItem(k, v);
        }
    }
}

function buildCloudPayload() {
    const backup = buildBackup();
    const extra = collectExtraStorage();
    const clean = JSON.parse(JSON.stringify({ backup, extra })) as {
        backup: ReturnType<typeof buildBackup>;
        extra: Record<string, string>;
    };
    const hash = JSON.stringify({ w: clean.backup.workspace, d: clean.backup.data, e: clean.extra });
    return { clean, hash };
}

async function saveToCloud(user: User, silent = true): Promise<{ ok: boolean; error?: string }> {
    try {
        const { clean, hash } = buildCloudPayload();
        if (silent && hash && hash === lastSyncedHash) return { ok: true };

        await setDoc(doc(db, 'users', user.uid), {
            email: user.email ?? '',
            displayName: user.displayName ?? '',
            updatedAt: serverTimestamp(),
            backup: clean.backup,
            extra: clean.extra,
        });
        lastSyncedHash = hash;
        return { ok: true };
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error('[firebase] Error guardando en la nube:', err);
        return { ok: false, error: msg };
    }
}

async function loadFromCloud(user: User): Promise<void> {
    try {
        const snap = await getDoc(doc(db, 'users', user.uid));
        if (!snap.exists()) {
            await saveToCloud(user, false);
            return;
        }
        const data = snap.data();
        const rawBackup = data?.backup;
        if (!rawBackup || validateBackup(rawBackup) !== null) return;

        const cloudExtra = (data?.extra && typeof data.extra === 'object' ? data.extra : {}) as Record<string, string>;
        const cloudHash = JSON.stringify({ w: rawBackup.workspace ?? null, d: rawBackup.data ?? {}, e: cloudExtra });
        const { hash: localHash } = buildCloudPayload();

        lastSyncedHash = cloudHash;

        if (cloudHash !== localHash && sessionStorage.getItem(CLOUD_APPLIED_KEY) !== user.uid) {
            sessionStorage.setItem(CLOUD_APPLIED_KEY, user.uid);
            applyExtraStorage(cloudExtra);
            scheduleCloudRestore(rawBackup);
        }
    } catch (err) {
        console.error('[firebase] Error cargando desde la nube:', err);
    }
}

function updateTopbarButton(host: HTMLElement, user: User | null): void {
    const el = host.querySelector<HTMLElement>('[data-action-id="oc.auth"]');
    if (!el) return;
    el.classList.add('oc-auth-btn');

    const activeUser = user || auth.currentUser;
    const expectedText = activeUser
        ? activeUser.displayName?.split(' ')[0] || activeUser.email?.split('@')[0] || 'Account'
        : t('Sign in', 'Iniciar sesión');

    const existingLabel = el.querySelector<HTMLElement>('.oc-auth-label');
    if (existingLabel && existingLabel.textContent === expectedText && Boolean(el.querySelector('.oc-auth-avatar')) === Boolean(activeUser?.photoURL)) {
        return;
    }

    el.replaceChildren();
    if (activeUser) {
        if (activeUser.photoURL) {
            el.append(h('img.oc-auth-avatar', { src: activeUser.photoURL, alt: '', referrerpolicy: 'no-referrer' }));
        }
        el.append(h('span.oc-auth-label', { text: expectedText }));
        el.title = t(
            `Signed in as ${activeUser.email ?? expectedText} (Cloud sync active)`,
            `Sesión iniciada: ${activeUser.email ?? expectedText} (Guardado en la nube activo)`,
        );
    } else {
        el.append(h('span.oc-auth-label', { text: expectedText }));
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
                'Cloud sync is active. Your charts, drawings, indicators, scripts, favorite timeframes and watchlists are saved automatically to your Google account.',
                'La sincronización en la nube está activa. Tus gráficos, dibujos, indicadores, scripts, temporalidades favoritas y listas se guardan automáticamente en tu cuenta de Google.',
            ),
        });
        const syncBtn = btn(t('Sync now', 'Sincronizar ahora'), {
            text: t('Sync now', 'Sincronizar ahora'),
            cls: 'oc-btn-primary',
            onClick: async () => {
                const res = await saveToCloud(user, false);
                if (res.ok) ctx.toast(t('Synced to cloud successfully', 'Sincronizado en la nube con éxito'), 'success');
                else ctx.toast(`${t('Sync failed', 'Error al sincronizar')}: ${res.error ?? ''}`, 'error');
            },
        });
        const outBtn = btn(t('Sign out', 'Cerrar sesión'), {
            text: t('Sign out', 'Cerrar sesión'),
            cls: 'oc-btn-danger',
            onClick: async () => {
                await signOut(auth);
                currentUser = null;
                sessionStorage.removeItem(CLOUD_APPLIED_KEY);
                updateTopbarButton(ctx.host, null);
                dlg.hide();
                ctx.toast(t('Signed out. Guest Mode active.', 'Sesión cerrada. Modo Invitado activo.'), 'info');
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
                    'Aviso de Modo Invitado: Tus datos solo se guardan en este navegador y NO se guardarán en la nube.',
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

            const keepButtonSynced = window.setInterval(() => {
                updateTopbarButton(ctx.host, currentUser || auth.currentUser);
            }, 500);

            const autoSync = window.setInterval(() => {
                const u = currentUser || auth.currentUser;
                if (u) void saveToCloud(u, true);
            }, 3000);

            const onLeave = (): void => {
                const u = currentUser || auth.currentUser;
                if (u) void saveToCloud(u, true);
            };
            window.addEventListener('pagehide', onLeave);
            window.addEventListener('storage', () => {
                const u = currentUser || auth.currentUser;
                if (!u) return;
                window.clearTimeout(syncTimer);
                syncTimer = window.setTimeout(() => void saveToCloud(u, true), 1500);
            });

            updateTopbarButton(ctx.host, auth.currentUser || currentUser);

            return () => {
                unsub();
                window.clearInterval(keepButtonSynced);
                window.clearInterval(autoSync);
                window.clearTimeout(syncTimer);
                window.removeEventListener('pagehide', onLeave);
            };
        },
    });
}
