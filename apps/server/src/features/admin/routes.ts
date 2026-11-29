import { Router } from 'express';
import { AdminSetUserStatusSchema, AdminUserStatusSchema } from '@cardarena/protocol';
import type { AuthService } from '../auth/auth-service.js';
import { requireAdmin, requireAuth } from '../auth/auth-service.js';
import { AppError, asyncHandler } from '../../errors.js';
import type { AdminUserService } from './admin-user-service.js';

export function createAdminRouter(deps: { users: AdminUserService; auth: AuthService }): Router {
  const router = Router();
  router.use(requireAuth, requireAdmin);

  router.get(
    '/users',
    asyncHandler(async (req, res) => {
      const rawStatus = String(req.query.status ?? 'all');
      const status = rawStatus === 'all' ? 'all' : AdminUserStatusSchema.safeParse(rawStatus);
      if (status !== 'all' && !status.success) {
        throw AppError.badRequest('VALIDATION', 'Invalid account status filter');
      }
      const limitRaw = Number.parseInt(String(req.query.limit ?? '25'), 10);
      const offsetRaw = Number.parseInt(String(req.query.offset ?? '0'), 10);
      const result = await deps.users.listUsers({
        query: String(req.query.q ?? ''),
        status: status === 'all' ? 'all' : status.data,
        limit: Number.isFinite(limitRaw) ? limitRaw : 25,
        offset: Number.isFinite(offsetRaw) ? offsetRaw : 0,
      });
      res.json(result);
    }),
  );

  router.patch(
    '/users/:userId/status',
    asyncHandler(async (req, res) => {
      const parsed = AdminSetUserStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        throw AppError.badRequest('VALIDATION', 'Invalid account status update', parsed.error.flatten());
      }
      const user = await deps.users.setUserStatus(
        req.auth!.user.id,
        String(req.params.userId ?? ''),
        parsed.data.status,
        parsed.data.reason,
      );
      if (parsed.data.status === 'suspended') {
        // The database revocation is transactional; this notification closes active sockets immediately.
        await deps.auth.revokeAllForUser(user.id);
      }
      res.json({ user });
    }),
  );

  return router;
}
