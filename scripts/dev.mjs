#!/usr/bin/env node
/**
 * Coordinated cross-platform local development launcher (`npm run dev`).
 *
 * Works across Windows (PowerShell / CMD) and WSL / Linux / macOS:
 * 1. Verifies that the configured backend port (`PORT`, default 8080) and frontend
 *    Vite port (`VITE_PORT`, default 5173) are not already occupied by another process.
 * 2. Boots the backend API & WebSocket server (`@cardarena/server`) on `PORT`.
 * 3. Polls `http://127.0.0.1:${PORT}/api/health` until PostgreSQL migrations finish
 *    and the server is ready, preventing Vite proxy `ECONNREFUSED` errors on startup.
 * 4. Launches the Vite dev server (`@cardarena/web`) on `VITE_PORT` with
 *    `VITE_API_TARGET` and `VITE_WS_TARGET` pointed at the active backend port.
 * 5. Tears down the full process tree of each child on SIGINT / SIGTERM / early exit
 *    (`taskkill /PID /T /F` on Windows; process-group `kill(-pid)` on WSL/Linux/macOS)
 *    so no orphaned `tsx` or `vite` processes remain bound to :8080 or :5173.
 */
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';

const isWindows = process.platform === 'win32';
const npmCmd = isWindows ? 'npm.cmd' : 'npm';

const port = Number.parseInt(process.env.PORT?.trim() || '8080', 10) || 8080;
const webPort = Number.parseInt(process.env.VITE_PORT?.trim() || '5173', 10) || 5173;
const apiTarget = process.env.VITE_API_TARGET?.trim() || `http://127.0.0.1:${port}`;
const wsTarget = process.env.VITE_WS_TARGET?.trim() || apiTarget.replace(/^http/i, 'ws');
const healthUrl = `${apiTarget}/api/health`;

function checkPortAvailable(portNumber, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.once('error', () => resolve(false));
    tester.once('listening', () => {
      tester.close(() => resolve(true));
    });
    tester.listen(portNumber, host);
  });
}

let shuttingDown = false;
const children = [];

function killChildTree(child, signal = 'SIGTERM') {
  if (!child || child.exitCode !== null || !child.pid) return;
  if (isWindows) {
    try {
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      return;
    } catch {
      // Fall back to child.kill below
    }
  } else {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // Process group already exited; fall back to direct child signal.
    }
  }
  try {
    child.kill(signal);
  } catch {
    // Already exited.
  }
}

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    killChildTree(child, 'SIGTERM');
  }
  const waitPromises = children.map(
    (child) =>
      new Promise((resolve) => {
        if (child.exitCode !== null) {
          resolve();
          return;
        }
        child.once('exit', () => resolve());
      }),
  );
  await Promise.race([
    Promise.all(waitPromises),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]);
  for (const child of children) {
    killChildTree(child, 'SIGKILL');
  }
  process.exit(code);
}

process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));

async function waitForBackendReady(timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (shuttingDown) return false;
    try {
      const res = await fetch(healthUrl);
      if (res.ok) return true;
    } catch {
      // Backend is still starting or running migrations.
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

const apiPortFree = await checkPortAvailable(port);
if (!apiPortFree) {
  console.error(
    `[dev] Port ${port} is already in use. Stop the existing process on port ${port} or set PORT=<free_port> before running "npm run dev".`,
  );
  process.exit(1);
}

const webPortFree = await checkPortAvailable(webPort);
if (!webPortFree) {
  console.error(
    `[dev] Port ${webPort} is already in use. Stop the existing process on port ${webPort} or set VITE_PORT=<free_port> before running "npm run dev".`,
  );
  process.exit(1);
}

const serverProc = spawn(npmCmd, ['run', 'dev:server'], {
  stdio: 'inherit',
  shell: isWindows,
  detached: !isWindows,
  env: { ...process.env, PORT: String(port) },
});
children.push(serverProc);

serverProc.on('exit', (code) => {
  if (!shuttingDown) {
    console.error(`[dev] Backend server exited early (code=${code ?? 1}).`);
    void shutdown(code ?? 1);
  }
});

const ready = await waitForBackendReady();
if (!ready && !shuttingDown) {
  console.error(`[dev] Backend did not become healthy at ${healthUrl} within timeout.`);
  await shutdown(1);
} else if (!shuttingDown) {
  const webProc = spawn(npmCmd, ['run', 'dev:web'], {
    stdio: 'inherit',
    shell: isWindows,
    detached: !isWindows,
    env: {
      ...process.env,
      PORT: String(port),
      VITE_PORT: String(webPort),
      VITE_API_TARGET: apiTarget,
      VITE_WS_TARGET: wsTarget,
    },
  });
  children.push(webProc);
  webProc.on('exit', (code) => {
    if (!shuttingDown) {
      void shutdown(code ?? 0);
    }
  });
}
