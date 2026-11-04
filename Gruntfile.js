const fs = require('fs');
const webpackConfig = require('./webpack.config.js');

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

    grunt.registerTask('default', [
        'clean:built',
        'clean:dist',
        'copy',
        'webpack:release',
        'compress'
    ]);
};