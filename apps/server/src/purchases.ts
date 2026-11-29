/**
 * Cosmetic catalog, inventory and the purchase integration boundary.
 *
 * Real purchases are intentionally NOT implemented. The endpoint validates its
 * input, logs the attempt, and answers 501 PAYMENTS_NOT_CONFIGURED. No coin
 * balance, entitlement or "purchase" row is ever created from client input.
 * When a store is configured, verification must happen server-side against the
 * provider API, keyed on a unique transaction id (see UNIQUE constraint).
 */
import { randomUUID } from 'node:crypto';
import { EquipSchema, PurchaseSchema } from '@cardarena/protocol';
import type { AuthUser } from './features/auth/auth-service.js';
import type { ServerConfig } from './config.js';
import type { Db, SqlExecutor } from './db.js';
import { AppError } from './errors.js';
import { log } from './logger.js';

export interface CatalogRow {
  id: string;
  sku: string;
  category: 'cardBack' | 'tableTheme' | 'avatar' | 'profileFrame' | 'effect';
  name_en: string;
  name_fa: string;
  description_en: string | null;
  description_fa: string | null;
  price_coins: number;
  enabled: boolean;
}

const EQUIP_COLUMN: Record<CatalogRow['category'], string> = {
  cardBack: 'card_back_id',
  tableTheme: 'table_theme_id',
  avatar: 'avatar_id',
  profileFrame: 'frame_id',
  effect: 'effect_id',
};

export class ShopService {
  constructor(
    private readonly db: Db,
    private readonly config: ServerConfig,
  ) {}

  async catalog(userId?: string): Promise<unknown[]> {
    const rows = await this.db.many<CatalogRow>(
      'SELECT * FROM cosmetics_catalog WHERE enabled = TRUE ORDER BY category, price_coins, sku',
    );
    const ownedRows = userId
      ? await this.db.many<{ item_id: string }>(
          'SELECT item_id FROM cosmetic_ownership WHERE user_id = $1',
          [userId],
        )
      : [];
    const owned = new Set(ownedRows.map((row) => row.item_id));
    const equipped = userId ? await this.equipment(userId) : {};
    const equippedIds = new Set(Object.values(equipped).filter(Boolean) as string[]);
    return rows.map((row) => ({
      id: row.id,
      sku: row.sku,
      category: row.category,
      name: { en: row.name_en, fa: row.name_fa },
      description:
        row.description_en || row.description_fa
          ? { en: row.description_en ?? '', fa: row.description_fa ?? '' }
          : null,
      priceCoins: Number(row.price_coins),
      enabled: Boolean(row.enabled),
      owned: owned.has(row.id),
      equipped: equippedIds.has(row.id),
    }));
  }

  async equipment(userId: string, executor: SqlExecutor = this.db): Promise<Record<string, string | null>> {
    const row = await executor.one<Record<string, string | null>>(
      'SELECT * FROM player_equipment WHERE user_id = $1',
      [userId],
    );
    return {
      cardBack: row?.card_back_id ?? null,
      tableTheme: row?.table_theme_id ?? null,
      avatar: row?.avatar_id ?? null,
      profileFrame: row?.frame_id ?? null,
      effect: row?.effect_id ?? null,
    };
  }

  async inventory(user: AuthUser): Promise<{
    items: unknown[];
    equipped: Record<string, string | null>;
    coinBalance: number;
  }> {
    const ownedRows = await this.db.many<{ item_id: string; acquired_at: string }>(
      'SELECT item_id, acquired_at FROM cosmetic_ownership WHERE user_id = $1',
      [user.id],
    );
    const ownedIds = ownedRows.map((row) => row.item_id);
    const all = (await this.catalog(user.id)) as { id: string; owned?: boolean }[];
    const items = all.filter((item) => ownedIds.includes(item.id));
    return {
      items,
      equipped: await this.equipment(user.id),
      coinBalance: user.coinBalance,
    };
  }

  /** Claim a free catalog item. Idempotent and server-authoritative. */
  async claim(user: AuthUser, itemIdRaw: unknown): Promise<{ itemId: string; alreadyOwned: boolean }> {
    const itemId = String(itemIdRaw ?? '');
    const item = await this.db.one<CatalogRow>(
      'SELECT * FROM cosmetics_catalog WHERE id = $1 AND enabled = TRUE',
      [itemId],
    );
    if (!item) throw AppError.notFound('Unknown catalog item');
    if (Number(item.price_coins) > 0) {
      throw new AppError(
        501,
        'PAYMENTS_NOT_CONFIGURED',
        'Paid cosmetics require a configured, verified store integration',
      );
    }
    const inserted = await this.db.one<{ item_id: string }>(
      `INSERT INTO cosmetic_ownership (user_id, item_id, source, acquired_at)
       VALUES ($1, $2, 'claim', $3)
       ON CONFLICT (user_id, item_id) DO NOTHING
       RETURNING item_id`,
      [user.id, item.id, new Date().toISOString()],
    );
    if (!inserted) return { itemId: item.id, alreadyOwned: true };
    log.info('shop.claimed', { userId: user.id, itemId: item.id });
    return { itemId: item.id, alreadyOwned: false };
  }

  async equip(user: AuthUser, input: unknown): Promise<Record<string, string | null>> {
    const parsed = EquipSchema.safeParse(input);
    if (!parsed.success) throw AppError.badRequest('VALIDATION', 'Invalid equip request');
    const item = await this.db.one<CatalogRow>(
      'SELECT * FROM cosmetics_catalog WHERE id = $1 AND enabled = TRUE',
      [parsed.data.itemId],
    );
    if (!item) throw AppError.notFound('Unknown catalog item');
    const owned = await this.db.one<{ ok: number }>(
      'SELECT 1 AS ok FROM cosmetic_ownership WHERE user_id = $1 AND item_id = $2',
      [user.id, item.id],
    );
    if (!owned) throw new AppError(403, 'FORBIDDEN', 'You do not own that item');
    const column = EQUIP_COLUMN[item.category];
    const now = new Date().toISOString();
    return this.db.tx(async (tx) => {
      await tx.query(
        `INSERT INTO player_equipment (user_id, ${column}, updated_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (user_id) DO UPDATE SET ${column} = EXCLUDED.${column}, updated_at = EXCLUDED.updated_at`,
        [user.id, item.id, now],
      );
      if (item.category === 'avatar') {
        await tx.query('UPDATE users SET avatar_id = $1 WHERE id = $2', [item.id, user.id]);
      }
      if (item.category === 'profileFrame') {
        await tx.query('UPDATE users SET frame_id = $1 WHERE id = $2', [item.id, user.id]);
      }
      return this.equipment(user.id, tx);
    });
  }

  /** Resolve equipped catalog rows (used by the profile screen). */
  async equippedItems(userId: string): Promise<Record<string, unknown | null>> {
    const ids = await this.equipment(userId);
    const resolve = async (id: string | null) => {
      if (!id) return null;
      const row = await this.db.one<CatalogRow>('SELECT * FROM cosmetics_catalog WHERE id = $1', [id]);
      if (!row) return null;
      return {
        id: row.id,
        sku: row.sku,
        category: row.category,
        name: { en: row.name_en, fa: row.name_fa },
        description: null,
        priceCoins: Number(row.price_coins),
        enabled: Boolean(row.enabled),
        owned: true,
        equipped: true,
      };
    };
    const [cardBack, tableTheme, avatar, profileFrame, effect] = await Promise.all([
      resolve(ids.cardBack ?? null),
      resolve(ids.tableTheme ?? null),
      resolve(ids.avatar ?? null),
      resolve(ids.profileFrame ?? null),
      resolve(ids.effect ?? null),
    ]);
    return {
      cardBack,
      tableTheme,
      avatar,
      profileFrame,
      effect,
    };
  }

  /**
   * Restore server-authoritative inventory and verified purchase records for
   * the signed-in account. Never fabricates new purchases; returns what the
   * database already holds.
   */
  async restore(user: AuthUser): Promise<{
    restoredCount: number;
    items: unknown[];
    equipped: Record<string, string | null>;
    purchases: unknown[];
  }> {
    const inv = await this.inventory(user);
    const purchases = await this.purchases(user.id);
    log.info('shop.restored', { userId: user.id, items: inv.items.length });
    return {
      restoredCount: inv.items.length,
      items: inv.items,
      equipped: inv.equipped,
      purchases,
    };
  }

  async purchases(userId: string): Promise<unknown[]> {
    return this.db.many(
      `SELECT id, item_id AS "itemId", provider, status, created_at AS "createdAt"
       FROM purchases WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [userId],
    );
  }

  purchase(user: AuthUser, input: unknown): never {
    const parsed = PurchaseSchema.safeParse(input);
    if (!parsed.success) throw AppError.badRequest('VALIDATION', 'Invalid purchase payload');
    log.warn('shop.purchase_unavailable', {
      userId: user.id,
      itemId: parsed.data.itemId,
      provider: parsed.data.receipt.provider,
      paymentsEnabled: this.config.paymentsEnabled,
    });
    // Deliberately no fulfillment: receipts from clients are not proof.
    throw new AppError(
      501,
      'PAYMENTS_NOT_CONFIGURED',
      'Purchases are disabled until a server-side store verification integration is configured',
    );
  }

  /**
   * Called only by a future verified provider webhook. Kept here to document the
   * intended idempotent fulfilment path; it is not reachable from the HTTP API.
   */
  async fulfilVerifiedPurchase(input: {
    userId: string;
    itemId: string;
    provider: string;
    providerTxnId: string;
    amountCents: number;
    currency: string;
  }): Promise<{ status: 'fulfilled' | 'duplicate' }> {
    const now = new Date().toISOString();
    return this.db.tx(async (tx) => {
      const inserted = await tx.one<{ id: string }>(
        `INSERT INTO purchases (id, user_id, item_id, provider, provider_txn_id, status, amount_cents, currency, created_at, verified_at)
         VALUES ($1, $2, $3, $4, $5, 'verified', $6, $7, $8, $9)
         ON CONFLICT (provider, provider_txn_id) DO NOTHING
         RETURNING id`,
        [
          randomUUID(),
          input.userId,
          input.itemId,
          input.provider,
          input.providerTxnId,
          input.amountCents,
          input.currency,
          now,
          now,
        ],
      );
      if (!inserted) return { status: 'duplicate' as const };
      await tx.query(
        `INSERT INTO cosmetic_ownership (user_id, item_id, source, acquired_at)
         VALUES ($1, $2, 'purchase', $3)
         ON CONFLICT (user_id, item_id) DO NOTHING`,
        [input.userId, input.itemId, now],
      );
      return { status: 'fulfilled' as const };
    });
  }
}
