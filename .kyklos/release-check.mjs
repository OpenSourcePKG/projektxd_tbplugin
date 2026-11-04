#!/usr/bin/env node
/**
 * Release pre-checks for the projektXD add-on. Read-only: nothing is changed.
 *
 * Usage: node release-check.mjs <check> <project-dir> <version> [arg]
 *
 *   git-clean           working tree clean, on branch main
 *   version-consistent  <version> == package.json == assets/manifest.json
 *   changelog           CHANGELOG.md has a "## [<version>]" section with content
 *   tag-free            tag v<version> does not exist yet (or already points at
 *                       HEAD, so an interrupted release can be resumed), and
 *                       <version> is higher than every existing v* tag
 *   tb-latest <url>     <url> (TB_LATEST_URL) is still the latest Thunderbird release
 */
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const [check, project, version, arg] = process.argv.slice(2);

if (!check || !project || !version) {
    console.error('usage: release-check.mjs <check> <project-dir> <version> [arg]');
    process.exit(2);
}

const git = (...args) => execFileSync('git', ['-C', project, ...args], {encoding: 'utf8'}).trim();
const readJson = (p) => JSON.parse(readFileSync(join(project, p), 'utf8'));
const fail = (msg) => { console.error(msg); process.exit(1); };
const ok = (msg) => { console.log(msg); process.exit(0); };

/** Compare dotted numeric versions: <0, 0, >0. */
const cmp = (a, b) => {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const d = (pa[i] ?? 0) - (pb[i] ?? 0);
        if (d !== 0) {
            return d;
        }
    }
    return 0;
};

switch (check) {
    case 'git-clean': {
        const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
        const dirty = git('status', '--porcelain');
        if (branch !== 'main') {
            fail(`not on main (on ${branch})`);
        }
        if (dirty) {
            fail(`working tree not clean:\n${dirty}`);
        }
        ok(`clean, on main at ${git('rev-parse', '--short', 'HEAD')}`);
        break;
    }
    case 'version-consistent': {
        const pkg = readJson('package.json').version;
        const manifest = readJson('assets/manifest.json').version;
        if (pkg !== version || manifest !== version) {
            fail(`version mismatch: release ${version}, package.json ${pkg}, assets/manifest.json ${manifest}`);
        }
        ok(`version ${version} in package.json and assets/manifest.json`);
        break;
    }
    case 'changelog': {
        const text = readFileSync(join(project, 'CHANGELOG.md'), 'utf8');
        const esc = version.replace(/\./g, '\\.');
        const m = text.match(new RegExp(`^## \\[${esc}\\][^\\n]*\\n([\\s\\S]*?)(?=^## \\[|$(?![\\s\\S]))`, 'm'));
        if (!m) {
            fail(`CHANGELOG.md has no "## [${version}]" section`);
        }
        if (!/^[-*] /m.test(m[1])) {
            fail(`CHANGELOG.md section ${version} has no entries`);
        }
        ok(`CHANGELOG.md: ${m[0].split('\n')[0]}`);
        break;
    }
    case 'tag-free': {
        const tag = `v${version}`;
        const tags = git('tag', '--list', 'v*').split('\n').filter(Boolean);
        if (tags.includes(tag)) {
            const tagged = git('rev-list', '-n', '1', tag);
            if (tagged !== git('rev-parse', 'HEAD')) {
                fail(`tag ${tag} already exists on another commit (${tagged.slice(0, 7)})`);
            }
            ok(`tag ${tag} already points at HEAD (resumed release)`);
        }
        const higher = tags.map((t) => t.slice(1)).filter((v) => /^\d+(\.\d+)*$/.test(v) && cmp(v, version) >= 0);
        if (higher.length > 0) {
            fail(`version ${version} is not higher than existing tag(s): ${higher.map((v) => `v${v}`).join(', ')}`);
        }
        ok(`tag ${tag} is free; latest tag ${tags.sort((a, b) => cmp(a.slice(1), b.slice(1))).pop() ?? '(none)'}`);
        break;
    }
    case 'tb-latest': {
        if (!arg) {
            fail('tb-latest needs the TB_LATEST_URL');
        }
        const res = await fetch('https://download.mozilla.org/?product=thunderbird-latest-SSL&os=linux64&lang=de', {redirect: 'manual'});
        const location = res.headers.get('location') ?? '';
        const latest = location.match(/releases\/([^/]+)\//)?.[1];
        const pinned = arg.match(/releases\/([^/]+)\//)?.[1];
        if (!latest) {
            fail(`could not determine the latest Thunderbird release (HTTP ${res.status})`);
        }
        if (latest !== pinned) {
            fail(`TB_LATEST_URL pins ${pinned}, but the latest Thunderbird release is ${latest} — update TB_LATEST_URL in .kyklos/.env`);
        }
        ok(`TB_LATEST_URL is the latest Thunderbird release (${latest})`);
        break;
    }
    default:
        fail(`unknown check ${check}`);
}
