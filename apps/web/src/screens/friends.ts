import { tryGetGame } from '@cardarena/games';
import { navigate } from '../app/router.js';
import { backButton, pageHeader, shell } from '../components/shell.js';
import { api, ApiError, type FriendEntry, type RoomInvitationEntry } from '../core/api.js';
import { h } from '../core/dom.js';
import { getActiveLang } from '../core/i18n.js';
import { isSignedIn } from '../core/session.js';
import { toast } from '../core/toast.js';
import { authScreen } from '../features/auth/auth-screen.js';

export function friendsScreen(host: HTMLElement): () => void {
  if (!isSignedIn()) {
    authScreen(host);
    return () => undefined;
  }

  let friends: FriendEntry[] = [];
  let invitations: RoomInvitationEntry[] = [];
  let loading = true;
  let disposed = false;
  const lang = getActiveLang();
  const tr = (en: string, fa: string) => (lang === 'fa' ? fa : en);

  async function load(): Promise<void> {
    if (disposed) return;
    loading = true;
    render();
    try {
      const res = await api.friends();
      if (disposed) return;
      friends = res.friends;
      invitations = res.invitations;
    } catch (err) {
      if (!disposed) toast((err as Error).message, 'danger');
    } finally {
      if (!disposed) {
        loading = false;
        render();
      }
    }
  }

  function render(): void {
    if (disposed) return;
    const usernameInput = h('input', {
      class: 'input',
      attrs: {
        type: 'text',
        placeholder: tr('Enter player username…', 'نام کاربری بازیکن…'),
        'data-testid': 'add-friend-input',
      },
    }) as HTMLInputElement;

    const addForm = h(
      'form',
      {
        class: 'panel panel--pad row',
        style: { gap: '8px', flexWrap: 'wrap' },
        attrs: { 'data-testid': 'add-friend-form' },
        on: {
          submit: async (e) => {
            e.preventDefault();
            const val = usernameInput.value.trim();
            if (!val) return;
            try {
              await api.addFriend(val);
              usernameInput.value = '';
              toast(tr('Friend added', 'به لیست دوستان اضافه شد'), 'ok');
              await load();
            } catch (err) {
              const msg = err instanceof ApiError ? err.message : tr('Could not add friend', 'خطا در افزودن دوست');
              toast(msg, 'danger');
            }
          },
        },
      },
      [
        usernameInput,
        h(
          'button',
          { class: 'btn btn--primary btn--sm', attrs: { type: 'submit', 'data-testid': 'add-friend-submit' } },
          [tr('Add friend', 'افزودن دوست')],
        ),
      ],
    );

    const invitesSection =
      invitations.length > 0
        ? h('section', { class: 'panel panel--pad stack', attrs: { 'data-testid': 'friend-invitations' } }, [
            h('h2', { class: 'section-title', text: tr('Room Invitations', 'دعوت‌نامه‌های اتاق') }),
            ...invitations.map((inv) => {
              const gameMeta = tryGetGame(inv.game)?.meta;
              const gameLabel = gameMeta ? (lang === 'fa' ? gameMeta.name.fa : gameMeta.name.en) : inv.game.toUpperCase();
              return h('div', { class: 'seat-row' }, [
                h('div', { class: 'seat-row__info' }, [
                  h('span', { class: 'seat-row__name', text: `${inv.fromDisplayName} → ${inv.roomCode}` }),
                  h('span', { class: 'seat-row__meta', text: gameLabel }),
                ]),
                h(
                  'button',
                  {
                    class: 'btn btn--primary btn--sm',
                    attrs: { type: 'button' },
                    on: {
                      click: async () => {
                        try {
                          await api.joinRoom(inv.roomCode);
                          navigate(`/room/${inv.roomCode}`);
                        } catch (err) {
                          toast((err as Error).message, 'danger');
                        }
                      },
                    },
                  },
                  [tr('Join room', 'ورود به اتاق')],
                ),
              ]);
            }),
          ])
        : null;

    const friendsList = loading
      ? h('div', { class: 'skeleton', style: { height: '140px' } })
      : friends.length === 0
        ? h('div', {
            class: 'panel panel--pad muted',
            text: tr('No friends added yet. Add a friend by username above.', 'هنوز دوستی اضافه نشده است.'),
          })
        : h(
            'section',
            { class: 'panel panel--pad stack', attrs: { 'data-testid': 'friends-list' } },
            friends.map((f) =>
              h('div', { class: 'seat-row' }, [
                h('div', { class: 'seat-row__avatar', text: f.displayName.slice(0, 1).toUpperCase() }),
                h('div', { class: 'seat-row__info' }, [
                  h('span', { class: 'seat-row__name', text: f.displayName }),
                  h('span', { class: 'seat-row__meta', text: `@${f.username}` }),
                ]),
                h(
                  'button',
                  {
                    class: 'btn btn--ghost btn--sm',
                    attrs: { type: 'button' },
                    on: {
                      click: async () => {
                        try {
                          await api.removeFriend(f.userId);
                          await load();
                        } catch (err) {
                          toast((err as Error).message || tr('Could not remove friend', 'خطا در حذف دوست'), 'danger');
                        }
                      },
                    },
                  },
                  [tr('Remove', 'حذف')],
                ),
              ]),
            ),
          );

    host.replaceChildren(
      shell({
        content: h('div', { class: 'stack' }, [
          pageHeader(
            tr('Friends & Invitations', 'دوستان و دعوت‌نامه‌ها'),
            tr('Connect with table partners and jump into private rooms.', 'با هم‌بازی‌ها ارتباط بگیرید و به اتاق‌های خصوصی بروید.'),
            backButton(),
          ),
          addForm,
          invitesSection,
          friendsList,
        ]),
        active: 'online',
      }),
    );
  }

  void load();
  return () => {
    disposed = true;
  };
}
