const fs = require('fs');
const {spawnSync} = require('child_process');
const webpackConfig = require('./webpack.config.js');

/** Gate around Thunderbird's webext-linter: exit 0 ok, 1 findings, 2 tool failure. */
const WEBEXT_LINT_GATE = '.kyklos/webext-lint-gate.sh';
const WEBEXT_LINT_CACHE = '.kyklos/webext-linter-cache';

/** Checks with a known, accepted finding; skipped in the build (none for projektXD). */
const WEBEXT_LINT_ACCEPTED = [];

/**
 * Path of the local webext-linter clone: WEBEXT_LINTER_PATH from the
 * environment, else from .kyklos/.env (where the release test keeps it).
 * @returns {string} empty when not configured
 */
const webextLinterPath = () => {
    if (process.env.WEBEXT_LINTER_PATH) {
        return process.env.WEBEXT_LINTER_PATH;
    }

    try {
        const match = fs.readFileSync('.kyklos/.env', 'utf8').match(/^WEBEXT_LINTER_PATH=(.*)$/mu);

        return match ? match[1].trim().replace(/^["']|["']$/gu, '') : '';
    } catch {
        return '';
    }
};

/**
 * Fixed timestamp for every XPI entry, so the archive does not depend on when
 * (or where) it was built. Archiver writes it as a UTC DOS time, so the build
 * machine's time zone does not matter either. SOURCE_DATE_EPOCH (seconds)
 * overrides it, following the reproducible-builds convention.
 */
const ARCHIVE_DATE = process.env.SOURCE_DATE_EPOCH
    ? new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000)
    : new Date('2000-01-01T00:00:00Z');

/**
 * Fixed permissions for every XPI entry, independent of the umask and of how
 * the files were checked out or unpacked.
 * @param {string} srcFile
 * @returns {number}
 */
const archiveMode = (srcFile) => (fs.statSync(srcFile).isDirectory() ? 0o755 : 0o644);

module.exports = (grunt) => {
    const outDir = 'built/';
    const outDirExtracted = 'dist/';

    const manifestJSONContent = grunt.file.readJSON('assets/manifest.json');

    grunt.initConfig({
        pkg: grunt.file.readJSON('package.json'),
        manifest: manifestJSONContent,
        clean: {
            built: `${outDir}`,
            dist: `${outDirExtracted}`
        },
        exec: {
            tsc: '"npm run tsc'
        },
        copy: {
            main: {
                files: [
                    {
                        expand: true,
                        cwd: 'assets/',
                        // src: ['**/*.{json,html}'],
                        src: ['**/*'],
                        dest: outDirExtracted
                    }
                ]
            }
        },
        webpack: {
            dev: webpackConfig,
            release: webpackConfig.map((config) => Object.assign({}, config, {
                mode: 'production'
            }))
        },
        compress: {
            main: {
                options: {
                    archive: `${outDir}/projektXD-${manifestJSONContent.version}.xpi`,
                    mode: 'zip'
                },
                files: [
                    {
                        expand: true,
                        cwd: outDirExtracted,
                        src: ['**'],
                        dest: '/',
                        // reproducible build: same sources -> byte-identical XPI
                        date: ARCHIVE_DATE,
                        mode: archiveMode
                    }
                    // makes all src relative to cwd
                ]
            }
        }
    });

    grunt.loadNpmTasks('grunt-exec');
    grunt.loadNpmTasks('grunt-contrib-clean');
    grunt.loadNpmTasks('grunt-contrib-copy');
    grunt.loadNpmTasks('grunt-contrib-compress');
    grunt.loadNpmTasks('grunt-webpack');

    /*
     * Check the built XPI with Thunderbird's webext-linter (API schemas + ATN
     * review policies, issue 7). Findings fail the build. A tool failure (e.g.
     * no network for the daily schema refresh) only warns, so offline builds
     * still work, unless WEBEXT_LINT_STRICT=1. Skipped with a notice when no
     * webext-linter clone is configured.
     */
    grunt.registerTask('webextlint', 'Check the XPI with Thunderbird\'s webext-linter', () => {
        const linter = webextLinterPath();

        if (!linter) {
            grunt.log.writeln('webext-linter skipped: set WEBEXT_LINTER_PATH (or add it to .kyklos/.env).');
            return true;
        }

        const xpi = `${outDir}projektXD-${manifestJSONContent.version}.xpi`;
        const result = spawnSync('bash', [WEBEXT_LINT_GATE, linter, xpi, WEBEXT_LINT_CACHE, WEBEXT_LINT_ACCEPTED.join(',')], {stdio: 'inherit'});

        if (result.status === 0) {
            return true;
        }

        if (result.status === 1) {
            grunt.fail.warn('webext-linter reported errors (see above).');
            return false;
        }

        if (process.env.WEBEXT_LINT_STRICT === '1') {
            grunt.fail.warn('webext-linter could not run (WEBEXT_LINT_STRICT=1).');
            return false;
        }

        grunt.log.warn('webext-linter could not run (e.g. no network) — XPI not checked.');
        return true;
    });

    grunt.registerTask('default', [
        'clean:built',
        'clean:dist',
        'copy',
        'webpack:release',
        'compress',
        'webextlint'
    ]);
};