// Runs `electron-vite dev` with ELECTRON_RUN_AS_NODE removed from the environment.
// Editor and extension-host terminals often export it, which makes Electron start
// as plain Node and exit with "bad option" instead of opening windows.
// Beside it, the player connector's browser client (ADR 0043) is rebuilt into out/web on every
// change, so a phone reload picks it up.
import { spawn, spawnSync } from 'node:child_process';

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const shell = process.platform === 'win32';

const web = spawn('vite', ['build', '--watch', '-c', 'vite.web.config.ts', '--logLevel', 'warn'], {
  env,
  stdio: 'inherit',
  shell,
});

const child = spawn('electron-vite', ['dev', ...process.argv.slice(2)], {
  env,
  stdio: 'inherit',
  shell,
});

/**
 * Ends the web watcher with the app. On Windows it runs under a shell, and killing the shell
 * leaves vite running (audit light#12): the whole tree goes instead.
 */
function stopWeb() {
  if (web.exitCode !== null) return;
  if (shell && web.pid)
    spawnSync('taskkill', ['/pid', String(web.pid), '/T', '/F'], { stdio: 'ignore' });
  else web.kill();
}

child.on('exit', (code, signal) => {
  stopWeb();
  process.exit(signal ? 1 : (code ?? 0));
});
