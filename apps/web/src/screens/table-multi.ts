import { tryGetGame, type GameId } from '@cardarena/games';
import { navigate } from '../app/router.js';
import { getActiveLang } from '../core/i18n.js';
import { confirmModal } from '../core/modal.js';
import { getSettings } from '../core/settings.js';
import { toast } from '../core/toast.js';
import { ArenaTableRenderer } from '../features/arena/game-tables.js';
import {
  MultiOfflineSession,
  clearPersistedMultiSession,
  getActiveMultiSession,
  restorePersistedMultiSession,
  setActiveMultiSession,
} from '../features/arena/offline-runner.js';
import { offlineGameScreen } from './game-offline.js';

export function multiTableScreen(host: HTMLElement, ctx: { params: Record<string, string> }): () => void {
  const gameId = (ctx.params.id ?? 'pasur') as GameId;
  if (gameId === 'hokm') {
    return offlineGameScreen(host);
  }

  const def = tryGetGame(gameId);
  if (!def) {
    navigate('/collection', { replace: true });
    return () => undefined;
  }

  let session = getActiveMultiSession();
  if (!session || session.gameId !== def.meta.id || session.isDisposed()) {
    session = restorePersistedMultiSession(def.meta.id);
    if (!session) {
      session = new MultiOfflineSession({
        gameId: def.meta.id,
        playerCount: def.meta.maxPlayers,
        difficulty: getSettings().difficulty,
      });
      setActiveMultiSession(session);
    }
  }

  const lang = getActiveLang();
  const tr = (en: string, fa: string) => (lang === 'fa' ? fa : en);
  let leaving = false;

  const renderer = new ArenaTableRenderer(host, {
    modeLabel:
      def.meta.maxPlayers === 1
        ? tr('Solo table', 'میز تک‌نفره')
        : tr(`Offline · ${session.playerCount}P`, `آفلاین · ${session.playerCount} نفره`),
    onAction: (action) => {
      const res = session!.act(action);
      if (!res.ok && res.message) {
        toast(res.message, 'danger');
      }
    },
    onHint: () => session!.getHint(),
    onRematch: () => {
      const fresh = new MultiOfflineSession({
        gameId: def.meta.id,
        playerCount: session!.playerCount,
        difficulty: session!.difficulty,
        options: session!.options,
      });
      session?.dispose();
      session = fresh;
      setActiveMultiSession(fresh);
      unsubscribe();
      unsubscribe = fresh.subscribe((v) => renderer.render(v));
    },
    onLeave: async () => {
      if (leaving) return;
      leaving = true;
      try {
        const view = session!.getView();
        if (view.phase !== 'matchOver') {
          const ok = await confirmModal({
            title: tr('Leave current table?', 'خروج از میز فعلی؟'),
            body: tr('Your current hand in progress will end.', 'دست در حال انجام پایان می‌یابد.'),
            confirmLabel: tr('Leave table', 'خروج'),
            cancelLabel: tr('Stay', 'ادامه بازی'),
            danger: true,
          });
          if (!ok) return;
        }
        session?.dispose();
        clearPersistedMultiSession(def.meta.id);
        setActiveMultiSession(null, { clearGameId: def.meta.id });
        navigate('/');
      } finally {
        leaving = false;
      }
    },
  });

  let unsubscribe = session.subscribe((view) => renderer.render(view));

  return () => {
    unsubscribe();
    renderer.destroy();
  };
}
