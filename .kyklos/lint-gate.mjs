#!/usr/bin/env node
/**
 * addons-linter gate for the packaged add-on — the same validator ATN runs on
 * upload.
 *
 * Fails (exit 1) on any linter error. Warnings are printed but do not fail the
 * gate. Warnings that are known false positives for a Thunderbird add-on
 * (addons-linter validates against Firefox, which lacks the Thunderbird-only
 * APIs and permissions) are counted but not listed.
 *
 * Usage: node lint-gate.mjs <project-dir> <xpi-path>
 */
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';

const [project, xpi] = process.argv.slice(2);

if (!project || !xpi) {
    console.error('usage: lint-gate.mjs <project-dir> <xpi-path>');
    process.exit(2);
}

/** Thunderbird-only APIs/permissions that Firefox's linter does not know. */
const THUNDERBIRD_NOISE = new Set(['UNSUPPORTED_API', 'MANIFEST_PERMISSIONS']);

const linter = join(project, 'node_modules', 'addons-linter', 'bin', 'addons-linter');
let out;

try {
    out = execFileSync(process.execPath, [linter, xpi, '--output', 'json'], {encoding: 'utf8', maxBuffer: 32 * 1024 * 1024});
} catch (e) {
    // addons-linter exits non-zero when it finds errors; the JSON is still on stdout.
    out = e.stdout;
    if (!out) {
        throw e;
    }
}

const report = JSON.parse(out);
const print = (level, m) => console.log(`${level} ${m.code}${m.file ? ` (${m.file})` : ''}: ${m.message}`);
const noise = report.warnings.filter((m) => THUNDERBIRD_NOISE.has(m.code));

for (const m of report.errors) {
    print('ERROR', m);
}

for (const m of report.warnings.filter((w) => !THUNDERBIRD_NOISE.has(w.code))) {
    print('WARNING', m);
}

console.log(`addons-linter: ${report.errors.length} error(s), ${report.warnings.length} warning(s) (${noise.length} Thunderbird-only API/permission notes), ${report.notices.length} notice(s)`);
process.exit(report.errors.length > 0 ? 1 : 0);
