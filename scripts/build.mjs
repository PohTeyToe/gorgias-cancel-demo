import { build } from 'esbuild'
const root = new URL('..', import.meta.url)
await build({
  absWorkingDir: (await import('node:url')).fileURLToPath(root), entryPoints: ['src/page.js'], outfile: 'public/app.js',
  bundle: true, minify: true, format: 'esm', target: 'es2022', loader: { '.graphql': 'text' }, define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'info',
})
