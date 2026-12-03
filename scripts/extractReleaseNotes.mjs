// ponytail: the Release workflow extracts the GitHub Release body for the
// pushed tag from this repo's CHANGELOG.md — previously the release was
// created with a one-line placeholder ("see the full changelog once assets
// finish uploading") and never got a real description.
//
// Usage: node scripts/extractReleaseNotes.mjs v1.1.2 [CHANGELOG.md]
// Prints the section under `## <version>` (tag with or without the v prefix)
// up to the next `## ` heading. Exits 1 with a message on stderr when the
// section is missing so the workflow can fall back.
import { readFileSync } from 'node:fs';

const tag = process.argv[2] ?? '';
const file = process.argv[3] ?? 'CHANGELOG.md';
const version = tag.replace(/^v/, '');

if (!version) {
  console.error('usage: node extractReleaseNotes.mjs <tag|version> [changelog-file]');
  process.exit(1);
}

const changelog = readFileSync(file, 'utf8');
const lines = changelog.split(/\r?\n/);
const start = lines.findIndex((line) => line.trim() === `## ${version}`);
if (start === -1) {
  console.error(`no "## ${version}" section in ${file}`);
  process.exit(1);
}

const body = [];
for (let i = start + 1; i < lines.length; i++) {
  if (/^## /.test(lines[i])) break;
  body.push(lines[i]);
}

const notes = body.join('\n').trim();
if (!notes) {
  console.error(`section "## ${version}" in ${file} is empty`);
  process.exit(1);
}
console.log(notes);
