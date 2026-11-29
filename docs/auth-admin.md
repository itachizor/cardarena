# Authentication and User Administration

## Feature locations

```text
apps/server/src/features/auth/
  auth-service.ts   registration, login, sessions, profile, account lifecycle, guards
  password.ts       scrypt hashing and password-strength checks
  routes.ts         /api/auth/* and /api/me HTTP routes

apps/server/src/features/admin/
  admin-user-service.ts   paged user search and audited status changes
  routes.ts               admin-only /api/admin/* endpoints

apps/web/src/features/auth/auth-screen.ts       login and self-registration UI
apps/web/src/features/admin/admin-users-screen.ts   bilingual admin user screen
```

The existing `users` and `sessions` tables remain the account source of truth. Every successful registration gets role `player` and status `active` from database defaults; public registration cannot set a role. The role is resolved from the database on each authenticated request, not trusted from browser storage.

## Roles and account status

- `player`: default role; can use normal signed-in features.
- `admin`: may search users and suspend/reactivate player accounts.
- `active`: account may authenticate.
- `suspended`: login and existing API/WebSocket sessions are rejected; resuming the account requires a fresh login.

Admin changes require a reason and create an `admin_actions` audit row. Admin accounts cannot be suspended from the user-management screen, and an administrator cannot suspend their own account. Role changes are deliberately not exposed as a public or admin-panel API.

## Bootstrap the first admin

1. Register the intended administrator through the normal sign-up screen.
2. Run the one-time local operator command, substituting that exact username:

   ```bash
   PROMOTE_ADMIN_CONFIRM=owner_name npm run admin:promote -- owner_name
   ```

   PowerShell:

   ```powershell
   $env:PROMOTE_ADMIN_CONFIRM = 'owner_name'
   npm run admin:promote -- owner_name
   Remove-Item Env:PROMOTE_ADMIN_CONFIRM
   ```

The command promotes an existing active account, records the bootstrap action, and never accepts a password or role through a public endpoint. Do not commit the confirmation variable or expose the command through the web server. After promotion, sign in again or open `/#/admin`; the server loads the current role from the database.

## Admin API

- `GET /api/admin/users?q=&status=all|active|suspended&limit=25&offset=0`
- `PATCH /api/admin/users/:userId/status` with `{ "status": "suspended" | "active", "reason": "..." }`

Both require an active authenticated admin session. The list omits deleted accounts and never returns password hashes. Suspending a player revokes their sessions and closes active authenticated sockets through the existing auth revocation flow.

## Trust boundary

Authentication here proves possession of a CardArena account, not a real-world identity: sign-up currently uses username and password, without email/phone verification. Match actions and outcomes remain server-authoritative in `RoomService`; `/api/matches/:matchId/verify` verifies a completed participant's deal commitment. The admin panel adds account moderation, not manual score editing. Ranked play should wait for a separate verified-contact and rating policy.
