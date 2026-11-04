#!/usr/bin/env node
/**
 * Build check for the packaged add-on manifest (dist/manifest.json).
 *
 * Fails (exit 1) unless:
 *  - there is no `strict_max_version` (ATN review, issue #9),
 *  - `strict_min_version` is still set,
 *  - the manifest version matches package.json.
 *
 * Usage: node check-manifest.mjs <project-dir>
 */
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const project = process.argv[2];

if (!project) {
    console.error('usage: check-manifest.mjs <project-dir>');
    process.exit(2);
}

const manifest = JSON.parse(readFileSync(join(project, 'dist', 'manifest.json'), 'utf8'));
const pkg = JSON.parse(readFileSync(join(project, 'package.json'), 'utf8'));
const gecko = (manifest.browser_specific_settings && manifest.browser_specific_settings.gecko) || {};
const problems = [];

if ('strict_max_version' in gecko) {
    problems.push(`strict_max_version must not be set (found ${gecko.strict_max_version})`);
}

if (!gecko.strict_min_version) {
    problems.push('strict_min_version is missing');
}

if (manifest.version !== pkg.version) {
    problems.push(`manifest version ${manifest.version} != package.json version ${pkg.version}`);
}

if (problems.length > 0) {
    for (const problem of problems) {
        console.error(problem);
    }
    process.exit(1);
}

console.log(`manifest ok: version ${manifest.version}, strict_min_version ${gecko.strict_min_version}, no strict_max_version`);
