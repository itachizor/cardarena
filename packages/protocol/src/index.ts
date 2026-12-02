/**
 * Shared REST + WebSocket contract.
 *
 * Every client→server message is parsed with zod before it reaches game logic.
 * Server→client messages are typed with the same schemas for tests and the
 * client's event handlers. Keep this package free of Node/DOM APIs.
 */
import { z } from 'zod';
import { GAME_IDS } from '@cardarena/games/ids';

export const SUITS = ['spades', 'hearts', 'diamonds', 'clubs'] as const;
export const SuitSchema = z.enum(SUITS);

export { GAME_IDS };
export const GameIdSchema = z.enum(GAME_IDS);
export type ProtocolGameId = z.infer<typeof GameIdSchema>;


export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'] as const;
export const RankSchema = z.enum(RANKS);
export const CardIdSchema = z.string().regex(/^[shdc]_(2|3|4|5|6|7|8|9|10|J|Q|K|A)(_[2-8]|_j[12])?$/);

export const CardSchema = z.object({
  id: CardIdSchema,
  suit: SuitSchema,
  rank: RankSchema,
  value: z.number().int().min(2).max(14),
});

export const PlayerIndexSchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);

export const PublicPlayerSchema = z.object({
  id: z.string(),
  name: z.string(),
  seat: PlayerIndexSchema,
  isBot: z.boolean(),
  handCount: z.number().int().min(0).max(13),
});

export const TrickPlaySchema = z.object({ player: PlayerIndexSchema, card: CardSchema });

export const CompletedTrickSchema = z.object({
  leader: PlayerIndexSchema,
  ledSuit: SuitSchema,
  plays: z.array(TrickPlaySchema).length(4),
  winner: PlayerIndexSchema,
});

export const RoundSummarySchema = z.object({
  roundNumber: z.number().int().min(1),
  hakem: PlayerIndexSchema,
  trumpSuit: SuitSchema,
  tricksByTeam: z.tuple([z.number(), z.number()]),
  tricksByPlayer: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  winningTeam: z.union([z.literal(0), z.literal(1)]),
  pointsAwarded: z.number().int(),
  sweep: z.boolean(),
  scoresAfter: z.tuple([z.number(), z.number()]),
});

export const MatchResultSchema = z.object({
  winnerTeam: z.union([z.literal(0), z.literal(1)]),
  scores: z.tuple([z.number(), z.number()]),
  roundsPlayed: z.number().int(),
  completedAtVersion: z.number().int(),
});

/** Per-seat projection. `hand` must only ever contain the recipient's cards. */
export const PlayerViewSchema = z.object({
  matchId: z.string(),
  rules: z.object({ targetScore: z.number().int(), sweepBonus: z.number().int(), roundMode: z.enum(['first-seven', 'all-tricks']).optional(), dealMode: z.enum(['packets', 'individual']).optional() }),
  phase: z.enum(['awaitingTrump', 'playing', 'roundOver', 'matchOver']),
  roundNumber: z.number().int().min(1),
  hakem: PlayerIndexSchema,
  trumpSuit: SuitSchema.nullable(),
  players: z.tuple([PublicPlayerSchema, PublicPlayerSchema, PublicPlayerSchema, PublicPlayerSchema]),
  turn: PlayerIndexSchema.nullable(),
  ledSuit: SuitSchema.nullable(),
  trick: z.array(TrickPlaySchema).max(4),
  lastTrick: CompletedTrickSchema.nullable(),
  completedTrickCount: z.number().int().min(0).max(13),
  playedCards: z.array(CardSchema),
  tricksByTeam: z.tuple([z.number(), z.number()]),
  tricksByPlayer: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  scores: z.tuple([z.number(), z.number()]),
  roundHistory: z.array(RoundSummarySchema),
  result: MatchResultSchema.nullable(),
  version: z.number().int(),
  you: PlayerIndexSchema,
  yourTeam: z.union([z.literal(0), z.literal(1)]),
  hand: z.array(CardSchema).max(13),
  legalCardIds: z.array(z.string()),
  canDeclareTrump: z.boolean(),
});

export const RoomStatusSchema = z.enum(['waiting', 'ready', 'playing', 'finished', 'closed']);

export const RoomSeatSchema = z.object({
  seat: PlayerIndexSchema,
  userId: z.string(),
  displayName: z.string(),
  ready: z.boolean(),
  connected: z.boolean(),
  isHost: z.boolean(),
});

export const RoomStateSchema = z.object({
  code: z.string().length(6),
  status: RoomStatusSchema,
  hostUserId: z.string(),
  seats: z.tuple([
    RoomSeatSchema.nullable(),
    RoomSeatSchema.nullable(),
    RoomSeatSchema.nullable(),
    RoomSeatSchema.nullable(),
  ]),
  createdAt: z.string(),
  gameVersion: z.number().int(),
  gameId: z.string().nullable(),
  gameType: GameIdSchema.optional(),
  minPlayers: z.number().int().min(1).max(4).optional(),
  maxPlayers: z.number().int().min(1).max(4).optional(),
});

export const GenericGameViewSchema = z
  .object({
    gameId: GameIdSchema,
    version: z.number().int(),
    you: z.number().int(),
    turn: z.number().int().nullable(),
    phase: z.string(),
    seats: z.array(z.record(z.string(), z.unknown())),
    hand: z.array(CardSchema),
    legal: z.array(z.record(z.string(), z.unknown())),
    status: z.object({ en: z.string(), fa: z.string() }),
    outcome: z.record(z.string(), z.unknown()).nullable(),
    scores: z.array(z.number()),
    canAct: z.boolean(),
  })
  .passthrough();

/* ------------------------------------------------------------------ events */

const requestId = z.string().min(6).max(96);
const expectedVersion = z.number().int().min(1).max(1_000_000);

/**
 * Strict discriminated union for all multi-game actions across CardArena's
 * games. Rejects unknown action types, unexpected extra properties, and
 * out-of-range field values before reaching game engine code.
 */
export const GameActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('declareTrump'), suit: SuitSchema }).strict(),
  z.object({ type: z.literal('playCard'), cardId: CardIdSchema }).strict(),
  z
    .object({
      type: z.literal('play'),
      cardId: CardIdSchema,
      captureIds: z.array(CardIdSchema).max(52).optional(),
      suit: SuitSchema.optional(),
      callUno: z.boolean().optional(),
    })
    .strict(),
  z.object({ type: z.literal('playCombo'), cardIds: z.array(CardIdSchema).min(1).max(5) }).strict(),
  z.object({ type: z.literal('bid'), bid: z.number().int().min(0).max(13) }).strict(),
  z
    .object({
      type: z.literal('contractBid'),
      bid: z.number().int().min(18).max(500),
      suit: SuitSchema.optional(),
      wager: z.enum(['punto', 'banco', 'tie']).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('bridgeBid'),
      callType: z.enum(['pass', 'bid', 'double', 'redouble']),
      level: z.number().int().min(1).max(7).optional(),
      strain: z.enum(['clubs', 'diamonds', 'hearts', 'spades', 'notrump']).optional(),
    })
    .strict(),
  z.object({ type: z.literal('fold') }).strict(),
  z.object({ type: z.literal('check') }).strict(),
  z.object({ type: z.literal('call') }).strict(),
  z.object({ type: z.literal('bet'), amount: z.number().int().min(1).max(1_000_000) }).strict(),
  z.object({ type: z.literal('raise'), amount: z.number().int().min(1).max(1_000_000) }).strict(),
  z.object({ type: z.literal('allIn') }).strict(),
  z.object({ type: z.literal('slap') }).strict(),
  z.object({ type: z.literal('snap') }).strict(),
  z.object({ type: z.literal('flip') }).strict(),
  z.object({ type: z.literal('callUno') }).strict(),
  z.object({ type: z.literal('catchUno'), targetSeat: z.number().int().min(0).max(3).optional() }).strict(),
  z.object({ type: z.literal('goOut'), cardId: CardIdSchema.optional() }).strict(),
  z.object({ type: z.literal('pass'), cardIds: z.array(CardIdSchema).length(3).optional() }).strict(),
  z.object({ type: z.literal('take') }).strict(),
  z.object({ type: z.literal('knock'), cardId: CardIdSchema.optional() }).strict(),
  z
    .object({
      type: z.literal('swap'),
      slotIndex: z.number().int().min(0).max(52),
      source: z.enum(['stock', 'discard', 'table']).optional(),
      cardId: CardIdSchema.optional(),
    })
    .strict(),
  z.object({ type: z.literal('claim'), cardId: CardIdSchema, declaredRank: RankSchema }).strict(),
  z.object({ type: z.literal('challenge') }).strict(),
  z.object({ type: z.literal('pair'), cardIds: z.array(CardIdSchema).min(1).max(2) }).strict(),
  z
    .object({
      type: z.literal('draw'),
      slotIndex: z.number().int().min(0).max(52).optional(),
    })
    .strict(),
  z.object({ type: z.literal('drawStock') }).strict(),
  z
    .object({
      type: z.literal('drawDiscard'),
      pickupIndex: z.number().int().min(0).max(108).optional(),
      cardIds: z.array(CardIdSchema).min(2).max(15).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('meld'),
      cardIds: z.array(CardIdSchema).min(3).max(15),
      rank: RankSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('layoff'),
      meldId: z.string().min(1).max(64),
      cardId: CardIdSchema,
    })
    .strict(),
  z.object({ type: z.literal('discard'), cardId: CardIdSchema }).strict(),
  z.object({ type: z.literal('buryCard'), cardId: CardIdSchema }).strict(),
  z
    .object({
      type: z.literal('ask'),
      targetSeat: z.number().int().min(0).max(3),
      rank: RankSchema,
    })
    .strict(),
  z.object({ type: z.literal('hit') }).strict(),
  z.object({ type: z.literal('stand') }).strict(),
  z.object({ type: z.literal('double') }).strict(),
  z.object({ type: z.literal('split') }).strict(),
  z.object({ type: z.literal('nextRound') }).strict(),
  z.object({ type: z.literal('nextDeal') }).strict(),
  z
    .object({
      type: z.literal('restart'),
      seed: z.number().int().min(0).max(0xffffffff).optional(),
      drawCount: z.union([z.literal(1), z.literal(3)]).optional(),
      suitCount: z.union([z.literal(1), z.literal(2), z.literal(4)]).optional(),
    })
    .strict(),
  z.object({ type: z.literal('setDrawCount'), drawCount: z.union([z.literal(1), z.literal(3)]) }).strict(),
  z.object({ type: z.literal('setSuitCount'), suitCount: z.union([z.literal(1), z.literal(2), z.literal(4)]) }).strict(),
  z.object({ type: z.literal('undo') }).strict(),
  z.object({ type: z.literal('recycle') }).strict(),
  z.object({ type: z.literal('dealRow') }).strict(),
  z.object({ type: z.literal('wasteToFoundation') }).strict(),
  z.object({ type: z.literal('wasteToTableau'), toCol: z.number().int().min(0).max(9) }).strict(),
  z.object({ type: z.literal('tableauToFoundation'), fromCol: z.number().int().min(0).max(9) }).strict(),
  z
    .object({
      type: z.literal('tableauToTableau'),
      fromCol: z.number().int().min(0).max(9),
      startIndex: z.number().int().min(0).max(52),
      toCol: z.number().int().min(0).max(9),
    })
    .strict(),
  z
    .object({
      type: z.literal('foundationToTableau'),
      suit: SuitSchema,
      toCol: z.number().int().min(0).max(9),
    })
    .strict(),
  z
    .object({
      type: z.literal('tableauToFreeCell'),
      fromCol: z.number().int().min(0).max(7),
      cellIndex: z.number().int().min(0).max(3),
    })
    .strict(),
  z
    .object({
      type: z.literal('freeCellToTableau'),
      cellIndex: z.number().int().min(0).max(3),
      toCol: z.number().int().min(0).max(7),
    })
    .strict(),
  z
    .object({
      type: z.literal('freeCellToFoundation'),
      cellIndex: z.number().int().min(0).max(3),
    })
    .strict(),
]);

export type ProtocolGameAction = z.infer<typeof GameActionSchema>;

export const ClientEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('auth'),
    requestId,
    payload: z.object({ token: z.string().min(20).max(200) }),
  }),
  z.object({ type: z.literal('room.subscribe'), requestId, payload: z.object({ code: z.string().length(6) }) }),
  z.object({ type: z.literal('room.ready'), requestId, payload: z.object({ ready: z.boolean() }) }),
  z.object({ type: z.literal('room.start'), requestId, payload: z.object({}) }),
  z.object({ type: z.literal('room.leave'), requestId, payload: z.object({}) }),
  z.object({
    type: z.literal('game.declareTrump'),
    requestId,
    payload: z.object({ suit: SuitSchema, expectedVersion }),
  }),
  z.object({
    type: z.literal('game.playCard'),
    requestId,
    payload: z.object({ cardId: z.string().min(3).max(8), expectedVersion }),
  }),
  z.object({
    type: z.literal('game.nextRound'),
    requestId,
    payload: z.object({ expectedVersion }),
  }),
  z.object({
    type: z.literal('game.action'),
    requestId,
    payload: z.object({
      action: GameActionSchema,
      expectedVersion,
    }),
  }),
  z.object({ type: z.literal('ping'), requestId, payload: z.object({}) }),
]);

export type ClientEvent = z.infer<typeof ClientEventSchema>;
export type ClientEventType = ClientEvent['type'];

export const ServerEventType = {
  hello: 'hello',
  roomState: 'room.state',
  error: 'error',
  pong: 'pong',
} as const;

export interface HelloMessage {
  type: 'hello';
  payload: { userId: string; displayName: string; serverTime: string };
}

export interface RoomStateMessage {
  type: 'room.state';
  payload: {
    room: z.infer<typeof RoomStateSchema>;
    /** Present only for seated players during a match. */
    view: z.infer<typeof PlayerViewSchema> | z.infer<typeof GenericGameViewSchema> | null;
  };
}

export interface ErrorMessage {
  type: 'error';
  payload: { code: string; message: string; requestId?: string };
}

export interface PongMessage {
  type: 'pong';
  payload: { requestId: string; serverTime: string };
}

export type ServerMessage = HelloMessage | RoomStateMessage | ErrorMessage | PongMessage;

/* ------------------------------------------------------------------- rules */

export const ErrorCode = {
  VALIDATION: 'VALIDATION',
  NOT_AUTHENTICATED: 'NOT_AUTHENTICATED',
  INVALID_CREDENTIALS: 'INVALID_CREDENTIALS',
  ACCOUNT_SUSPENDED: 'ACCOUNT_SUSPENDED',
  USERNAME_TAKEN: 'USERNAME_TAKEN',
  RATE_LIMITED: 'RATE_LIMITED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  ROOM_NOT_FOUND: 'ROOM_NOT_FOUND',
  ROOM_FULL: 'ROOM_FULL',
  ALREADY_STARTED: 'ALREADY_STARTED',
  NOT_IN_ROOM: 'NOT_IN_ROOM',
  INVALID_STATE: 'INVALID_STATE',
  STALE_STATE: 'STALE_STATE',
  ILLEGAL_MOVE: 'ILLEGAL_MOVE',
  DUPLICATE_REQUEST: 'DUPLICATE_REQUEST',
  PAYMENTS_NOT_CONFIGURED: 'PAYMENTS_NOT_CONFIGURED',
  INTERNAL: 'INTERNAL',
  NOT_IMPLEMENTED: 'NOT_IMPLEMENTED',
} as const;

export type ErrorCodeName = (typeof ErrorCode)[keyof typeof ErrorCode];

export interface ApiErrorBody {
  error: {
    code: ErrorCodeName | string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}

/* ------------------------------------------------------------ REST schemas */

export const RegisterSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3)
    .max(20)
    .regex(/^[a-zA-Z0-9_]+$/),
  password: z.string().min(10).max(72),
  displayName: z.string().trim().min(2).max(24),
}).strict();

export const LoginSchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(200),
});

export const ChangePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(10).max(72),
});

export const DeleteAccountSchema = z.object({
  currentPassword: z.string().min(1).max(200),
});

export const UpdateProfileSchema = z.object({
  displayName: z.string().trim().min(2).max(24),
});

export const AdminUserStatusSchema = z.enum(['active', 'suspended']);
export const AdminSetUserStatusSchema = z.object({
  status: AdminUserStatusSchema,
  reason: z.string().trim().min(3).max(500),
}).strict();
export type AdminUserStatus = z.infer<typeof AdminUserStatusSchema>;
export type AdminSetUserStatusInput = z.infer<typeof AdminSetUserStatusSchema>;

export const JoinRoomSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{6}$/),
});

export const ReadySchema = z.object({ ready: z.boolean() });

export const EquipSchema = z.object({ itemId: z.string().min(1).max(64) });

export const PurchaseSchema = z.object({
  itemId: z.string().min(1).max(64),
  receipt: z.object({
    provider: z.string().min(1).max(32),
    payload: z.string().max(8192),
  }),
});

export type RegisterInput = z.infer<typeof RegisterSchema>;
export type LoginInput = z.infer<typeof LoginSchema>;
export type JoinRoomInput = z.infer<typeof JoinRoomSchema>;
export type RoomState = z.infer<typeof RoomStateSchema>;
export type RoadView = z.infer<typeof PlayerViewSchema>;

/** Room codes avoid look-alike characters (0/O, 1/I). */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;
