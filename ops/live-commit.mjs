/**
 * Is what runs live in GitHub?  node ops/live-commit.mjs https://crm.vinnora.com
 * Fails when the live server runs code that is not on main, or was built with uncommitted changes.
 */
import { execFileSync } from 'node:child_process';

const git = (...args) => execFileSync('git', args, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
const stop = (m) => {
  console.error(m);
  process.exit(1);
};

const site = process.argv[2];
if (!site) stop('Give the address of the site, e.g. https://crm.example.com');
const res = await fetch(new URL('/api/health', site), { redirect: 'manual', signal: AbortSignal.timeout(15_000) }).catch((e) => stop(`No answer from ${site}: ${e.message}`));
const { commit } = await res.json().catch(() => ({}));
if (!commit || commit === 'unknown') stop('The live server does not say which commit it runs. It is older than this check, or was built without git: set GIT_COMMIT when building.');
if (commit.endsWith('-changed')) stop(`The live server was built from ${commit.slice(0, 12)} with changes that are in no commit.`);
git('fetch', '--quiet', '--tags', 'origin');
try {
  git('merge-base', '--is-ancestor', commit, 'origin/main');
} catch {
  stop(`The live server runs ${commit.slice(0, 12)}, which is not on main in GitHub.`);
}
const tags = git('tag', '--points-at', commit);
console.log(`The live server runs ${commit.slice(0, 12)}${tags ? ` (${tags.split('\n').join(', ')})` : ', which has no release tag'}. It is on main in GitHub.`);
