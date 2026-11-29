import { t } from '../core/i18n.js';
import { getSettings, updateSettings } from '../core/settings.js';
import { confirmModal } from '../core/modal.js';
import { toast } from '../core/toast.js';
import { unlockAudio } from '../core/sound.js';
import { GameTableView } from '../features/game/hokm/table-view.js';
import {
  getActiveOfflineGame,
  restorePersistedOfflineGame,
  setActiveOfflineGame,
} from '../features/offline/controller.js';
import { navigate } from '../app/router.js';

export function offlineGameScreen(host: HTMLElement): () => void {
  let game = getActiveOfflineGame();
  if (!game || game.isDisposed()) {
    game = restorePersistedOfflineGame((won) =>
      toast(won ? t('table.matchEnd.win') : t('table.matchEnd.lose'), won ? 'ok' : 'info'),
    );
  }
  if (!game) {
    // Direct navigation or reload with no saved match in progress.
    toast(t('offline.setup.title'), 'info');
    navigate('/play/offline', { replace: true });
    return () => undefined;
  }

  unlockAudio();
  let table: GameTableView | null = null;
  let finishedShown = false;
  let leaving = false;

  const leave = async () => {
    if (leaving) return;
    leaving = true;
    try {
      if (!game.snapshot().finished) {
        const confirmed = await confirmModal({
          title: t('table.leaveConfirm.title'),
          body: t('table.leaveConfirm.body'),
          confirmLabel: t('table.leaveConfirm.leave'),
          cancelLabel: t('table.leaveConfirm.stay'),
          danger: true,
        });
        if (!confirmed) return;
      }
      game.dispose();
      setActiveOfflineGame(null);
      navigate('/');
    } finally {
      leaving = false;
    }
  };

  const view = new GameTableView(game.snapshot().view, game.snapshot().meta, {
    onPlayCard: (cardId) => {
      game.playHumanCard(cardId);
    },
    onDeclareTrump: (suit) => {
      game.declareHumanTrump(suit);
    },
    onNextRound: () => {
      game.nextRound();
    },
    onLeave: () => {
      void leave();
    },
    onRestart: () => {
      game.restart();
      finishedShown = false;
    },
    onToggleSound: () => {
      const next = !getSettings().sound;
      updateSettings({ sound: next });
      toast(next ? t('table.soundOn') : t('table.soundOff'), 'info');
      if (next) unlockAudio();
    },
  });
  table = view;
  host.replaceChildren(view.el);

  const unsubscribe = game.subscribe((snapshot) => {
    if (!table) return;
    table.update(snapshot.view, snapshot.meta);
    if (snapshot.finished && !finishedShown) {
      finishedShown = true;
    }
  });

  return () => {
    unsubscribe();
    table?.destroy();
  };
}
