// Bundles the viewer into www/: viewer.js, viewer.css, and the font files under www/assets/.
// `npm run build` runs it once; serve.mjs --watch reuses these options to rebuild on save.
import * as esbuild from 'esbuild';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// `import build from 'build-info'`: when and from which commit this bundle was built, so a stale
// viewer is easy to spot. Worked out on every build, including each rebuild in watch mode.
// Outside a git checkout (the Docker build) the commit is empty.
const git = (args) => {
  try {
    return execSync(`git ${args}`, { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim();
  } catch {
    return '';
  }
};
const buildInfo = {
  name: 'build-info',
  setup(build) {
    build.onResolve({ filter: /^build-info$/ }, () => ({ path: 'build-info', namespace: 'build-info' }));
    build.onLoad({ filter: /.*/, namespace: 'build-info' }, () => {
      const commit = git('rev-parse --short HEAD');
      const dirty = commit !== '' && git('status --porcelain -- .') !== '';
      return { contents: JSON.stringify({ commit, dirty, time: new Date().toISOString() }), loader: 'json' };
    });
  },
};

export const options = {
  absWorkingDir: fileURLToPath(new URL('..', import.meta.url)),
  entryPoints: { viewer: 'src/main.tsx' },
  bundle: true,
  format: 'esm',
  target: 'es2022',
  outdir: 'www',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  loader: { '.woff2': 'file', '.woff': 'file' },
  assetNames: 'assets/[name]-[hash]',
  minify: true,
  sourcemap: 'linked',
  logLevel: 'info',
  plugins: [buildInfo],
};

if (import.meta.url === `file://${process.argv[1]}`) await esbuild.build(options);
