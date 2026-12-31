import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(rootDir, '../..');
const BASE_PATH = '/agentkit/ui/';

/**
 * Rewrite `import { Button, Dialog, setTheme } from '@king-design/vue'` into
 * direct subpath imports so Vite/Rolldown never traverses heavy barrel entries
 * (`xmarkdown` / `mermaid` / `monaco-editor` / `mxgraphx`).
 */
function kpcOnDemandPlugin(): Plugin {
  const pkgRoot = resolve(repoRoot, 'node_modules/@king-design/vue');
  const symbolMap = new Map<string, string>();
  const collectExports = (file: string, seen = new Set<string>()): string[] => {
    if (seen.has(file)) return [];
    seen.add(file);
    let src = '';
    for (const candidate of [file, `${file}.js`, `${file}/index.js`]) {
      try { src = readFileSync(candidate, 'utf8'); file = candidate; break; } catch {}
    }
    if (!src) return [];
    const names: string[] = [];
    for (const m of src.matchAll(/export\s+(?:var|let|const|function|class)\s+([A-Za-z_$][\w$]*)/g)) names.push(m[1]);
    for (const m of src.matchAll(/export\s*\{([^}]+)\}/g)) {
      for (const part of m[1].split(',')) {
        const alias = part.trim().split(/\s+as\s+/);
        const name = (alias[1] || alias[0] || '').trim();
        if (name && name !== 'default') names.push(name);
      }
    }
    for (const m of src.matchAll(/export\s*\*\s*from\s*['"]([^'"]+)['"]/g)) {
      names.push(...collectExports(resolve(dirname(file), m[1]), seen));
    }
    return names;
  };
  for (const line of readFileSync(resolve(pkgRoot, 'index.js'), 'utf8').split('\n')) {
    const named = line.match(/^export\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/);
    if (named) {
      for (const sym of named[1].split(',').map(s => s.trim()).filter(Boolean)) symbolMap.set(sym, named[2].replace(/^\.\//, ''));
      continue;
    }
    const star = line.match(/^export\s*\*\s*from\s*['"]([^'"]+)['"]/);
    if (star) {
      const target = star[1].replace(/^\.\//, '');
      for (const sym of collectExports(resolve(pkgRoot, star[1]))) symbolMap.set(sym, target);
    }
  }

  return {
    name: 'kpc-on-demand',
    enforce: 'pre',
    transform(code, id) {
      if (id.includes('node_modules') || !code.includes('@king-design/vue')) return null;
      const rewritten = code.replace(
        /import\s*\{([^}]+)\}\s*from\s*['"]@king-design\/vue['"]\s*;?/g,
        (full, specifiers: string) => {
          const groups = new Map<string, string[]>();
          for (const raw of specifiers.split(',').map(s => s.trim()).filter(Boolean)) {
            if (/^type\s+/.test(raw)) continue;
            const imported = raw.split(/\s+as\s+/)[0].trim();
            const subpath = symbolMap.get(imported);
            if (!subpath) return full;
            const list = groups.get(subpath) ?? [];
            list.push(raw);
            groups.set(subpath, list);
          }
          return [...groups.entries()]
            .map(([subpath, list]) => `import { ${list.join(', ')} } from '@king-design/vue/${subpath}';`)
            .join('\n');
        },
      );
      return rewritten === code ? null : { code: rewritten, map: null };
    },
  };
}

/**
 * Expose the same `/agentkit/ui/entry.js` and `/agentkit/ui/style.css` URLs in
 * Vite Dev Server so the Host proxy and React bridge need zero dev-only paths.
 */
function devEntryPlugin(): Plugin {
  return {
    name: 'studio-ui-dev-entry',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url || '').split('?')[0];
        if (pathname === `${BASE_PATH}entry.js`) {
          res.statusCode = 200;
          res.setHeader('content-type', 'text/javascript; charset=utf-8');
          res.setHeader('cache-control', 'no-store');
          res.end(`import '${BASE_PATH}@vite/client';\nexport * from '${BASE_PATH}src/entry.ts';\n`);
          return;
        }
        if (pathname === `${BASE_PATH}style.css`) {
          res.statusCode = 200;
          res.setHeader('content-type', 'text/css; charset=utf-8');
          res.setHeader('cache-control', 'no-store');
          res.end('/* dev: styles are injected by Vite HMR */\n');
          return;
        }
        next();
      });
    },
  };
}

export default defineConfig({
  root: rootDir,
  base: BASE_PATH,
  plugins: [kpcOnDemandPlugin(), devEntryPlugin(), vue()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    cors: true,
    fs: { allow: [repoRoot] },
    hmr: { protocol: 'ws', host: '127.0.0.1', port: 5173 },
  },
  optimizeDeps: {
    exclude: ['@king-design/vue'],
  },
  define: {
    'process.env.NODE_ENV': JSON.stringify(process.env.NODE_ENV || 'production'),
  },
  build: {
    outDir: resolve(repoRoot, 'dist/studio-ui'),
    emptyOutDir: true,
    sourcemap: false,
    cssCodeSplit: false,
    assetsInlineLimit: 4096,
    target: 'es2022',
    rollupOptions: {
      input: resolve(rootDir, 'src/entry.ts'),
      preserveEntrySignatures: 'strict',
      output: {
        format: 'es',
        entryFileNames: 'entry.js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: assetInfo => assetInfo.names?.some(n => n.endsWith('.css')) ? 'style.css' : 'assets/[name]-[hash][extname]',
      },
    },
  },
});
