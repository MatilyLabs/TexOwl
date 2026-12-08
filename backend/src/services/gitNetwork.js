/**
 * How TexOwl's own Git commands talk to GitHub, whatever the user's Git is
 * set up to do. A user's global settings apply to every Git command on the
 * computer, TexOwl's included, and three of them matter here:
 *
 * - core.hooksPath: hooks of the user's (a secret scanner, a company
 *   pre-push check) would run inside TexOwl's command, with the sign-in in
 *   their environment, and could refuse a push TexOwl then cannot explain.
 * - url.<x>.insteadOf / pushInsteadOf: commonly set to turn
 *   https://github.com/ into SSH. TexOwl signs in over https only.
 * - protocols other than https are not used at all.
 */
import fs from 'fs';
import path from 'path';
import { dataDir } from '../config/paths.js';

// An empty folder: where Git is told to look for hooks, so it finds none.
const noHooksDir = path.join(dataDir, 'git-no-hooks');

/**
 * Options that go before the Git command (`git <these> push ...`).
 * `url`: the address the command talks to; it is used exactly as written.
 * `localFolders`: tests push to folders of this computer.
 */
export function ownGitOptions({ url = null, localFolders = false } = {}) {
  fs.mkdirSync(noHooksDir, { recursive: true });
  const options = [
    '-c', 'protocol.allow=never', '-c', 'protocol.https.allow=always',
    ...(localFolders ? ['-c', 'protocol.file.allow=always'] : []),
    '-c', `core.hooksPath=${noHooksDir}`,
  ];
  // Of several rewrites that match, Git takes the longest: the whole address
  // rewritten to itself wins over any rule of the user's for its beginning.
  // ("-c name=value" is split at the first "=", so an address with one is left alone.)
  if (url && !url.includes('=') && !/[\r\n]/.test(url)) {
    options.push('-c', `url.${url}.insteadOf=${url}`, '-c', `url.${url}.pushInsteadOf=${url}`);
  }
  return options;
}
