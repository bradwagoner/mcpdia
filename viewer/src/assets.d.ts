// esbuild bundles CSS imports into viewer.css.
declare module '*.css';
// When and from which commit the bundle was built (scripts/build.mjs).
declare module 'build-info' {
  const info: { commit: string; dirty: boolean; time: string };
  export default info;
}
