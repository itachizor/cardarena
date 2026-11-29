import { getGame, type BaseView } from '@cardarena/games';

export const TRICK_TAKING_GAME_IDS = new Set<string>([
  'hokm',
  'spades',
  'hearts',
  'whist',
  'bridge',
  'euchre',
  'oh-hell',
  'sixty-six',
  'briscola',
  'shelem',
  'belote',
  'skat',
  'whist-bid',
  'tressette',
  'pinochle',
]);
export function extractTrickWinsForView(view: BaseView): {
  readonly bySeat: readonly number[];
  readonly byTeam: readonly [number, number] | null;
} {
  const extra = view as unknown as Record<string, unknown>;
  const seatCount = view.seats.length;

  let bySeat: number[] = new Array<number>(seatCount).fill(0);
  if (Array.isArray(extra.tricksWon) && extra.tricksWon.length === seatCount) {
    bySeat = (extra.tricksWon as readonly number[]).map((v) => Number(v) || 0);
  } else if (Array.isArray(extra.tricksBySeat) && extra.tricksBySeat.length === seatCount) {
    bySeat = (extra.tricksBySeat as readonly number[]).map((v) => Number(v) || 0);
  } else {
    bySeat = view.seats.map((seat) => {
      const labelEn = seat.label?.en ?? '';
      // Match patterns like "Tricks: 2/3", "Tricks: 4", "3 tricks", "T:2"
      const m1 = labelEn.match(/Tricks:\s*(\d+)/i);
      if (m1) return Number(m1[1]);
      const m2 = labelEn.match(/(\d+)\s*tricks/i);
      if (m2) return Number(m2[1]);
      return 0;
    });
  }

  let byTeam: [number, number] | null = null;
  if (Array.isArray(extra.tricksByTeam) && extra.tricksByTeam.length >= 2) {
    byTeam = [Number(extra.tricksByTeam[0]) || 0, Number(extra.tricksByTeam[1]) || 0];
  } else if (seatCount === 4 && getGame(view.gameId).meta.teamPlay) {
    byTeam = [(bySeat[0] ?? 0) + (bySeat[2] ?? 0), (bySeat[1] ?? 0) + (bySeat[3] ?? 0)];
  }

  return { bySeat, byTeam };
}
