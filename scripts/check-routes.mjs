/**
 * Checks that both routes out of this repository still carry every skill: the Claude Code plugin
 * (its manifests, validated strictly) and the npx skills installer (which silently drops a skill
 * whose frontmatter a strict YAML parser rejects, so every folder under skills/ has to be listed).
 *
 *   node scripts/check-routes.mjs
 *
 * The plugin check needs the claude CLI and is skipped, with a note, where there is none (CI);
 * the installer check runs npx skills@latest.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import process from 'node:process';

// Warnings the strict validation raises about this repository's layout on purpose. The root CLAUDE.md
// governs work on the repository and is meant to stay out of the plugin's context.
const ACCEPTED_WARNINGS = [/^root: CLAUDE\.md at the plugin root is not loaded as project context\./];

function main() {
  let failed = false;

  // The plugin route: claude validates marketplace.json, plugin.json and every skill they name.
  if (run('claude --version').status !== 0) {
    process.stderr.write('check-routes: claude not found, plugin validation skipped\n');
  } else {
    const claude = run('claude plugin validate . --strict');
    if (claude.status !== 0 && !acceptedOnly(claude)) {
      process.stdout.write(`${claude.stdout}${claude.stderr}`);
      failed = true;
    }
  }

  // The installer route: every skill folder has to appear in what the installer lists. The listing
  // comes coloured in a terminal that claims colour, so its escape codes go before the names are matched.
  const installer = run('npx -y skills@latest add . --list');
  const listing = `${installer.stdout}${installer.stderr}`.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '');
  if (installer.status !== 0) {
    process.stdout.write(listing);
    failed = true;
  } else {
    const missing = fs
      .readdirSync('skills', { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((name) => !new RegExp(`^\\W*${name}\\s*$`, 'm').test(listing));

    for (const name of missing) {
      process.stdout.write(`skills/${name}: the npx skills installer does not list it\n`);
    }
    failed ||= missing.length > 0;
  }

  if (failed) {
    process.exitCode = 1;
    return;
  }

  process.stdout.write('check-routes: plugin and installer carry every skill\n');
}

/**
 * Whether a failed strict validation failed on accepted warnings alone: the plain validation, which
 * fails on errors only, has to pass, and every warning in the part of the output that decides the
 * result has to be one of ACCEPTED_WARNINGS. The plugin directory checks printed after that part do
 * not decide the result.
 *
 * @param {import('node:child_process').SpawnSyncReturns<string>} strict
 */
function acceptedOnly(strict) {
  if (run('claude plugin validate .').status !== 0) {
    return false;
  }

  const deciding = `${strict.stdout}${strict.stderr}`.split('Plugin directory checks')[0];
  const warnings = [...deciding.matchAll(/❯\s*(.+)/g)].map((match) => match[1].trim());

  return (
    warnings.length > 0 &&
    warnings.every((text) => ACCEPTED_WARNINGS.some((pattern) => pattern.test(text)))
  );
}

/**
 * Runs a fixed command line through the shell: npx and claude are command scripts on Windows.
 *
 * @param {string} line
 */
function run(line) {
  return spawnSync(line, { encoding: 'utf8', shell: true });
}

main();
