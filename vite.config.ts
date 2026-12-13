import { defineConfig, loadEnv, type HtmlTagDescriptor, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { sentryVitePlugin } from '@sentry/vite-plugin'
import path from 'node:path'

import { readEnvironmentInput, resolveEnvironment } from './src/lib/environmentContract'
import { localStackUnreachableReason } from './src/lib/localStackHealth'

import siteConfiguration from './.figma/make/site.json'
import appPackage from './package.json'

// Vite config — https://vitejs.dev/config/
export default defineConfig(({ mode, isPreview }) => {
  // .figma/make/deploy-preview passes `--mode development` for cached-preview builds.
  const emitSourcemaps = mode === 'development'

  // ── Release identity and source maps ───────────────────────────────────────────────────────────
  //
  // Every error the app reports is tagged with the commit it was built from, so "production is
  // broken" can be tied to a deploy instead of to a guess. The value comes from the build machine,
  // never from a person: Vercel exports VERCEL_GIT_COMMIT_SHA, GitHub Actions exports GITHUB_SHA,
  // and a workflow may name the release explicitly with VITE_RELEASE.
  //
  // Source-map upload is opt-in on three CI-only values (SENTRY_AUTH_TOKEN, SENTRY_ORG,
  // SENTRY_PROJECT). Without them the build is byte-for-byte what it was before this existed — no
  // maps, no upload attempt. With them the maps are emitted hidden, uploaded, and then removed from
  // dist. An upload failure warns instead of failing the build: a monitoring vendor being briefly
  // unavailable must not block a release, and the warning says the stack traces will be minified.
  const releaseId = (
    process.env.VITE_RELEASE ??
    process.env.VERCEL_GIT_COMMIT_SHA ??
    process.env.GITHUB_SHA ??
    ''
  ).trim()
  const sentryAuthToken = (process.env.SENTRY_AUTH_TOKEN ?? '').trim()
  const sentryOrg = (process.env.SENTRY_ORG ?? '').trim()
  const sentryProject = (process.env.SENTRY_PROJECT ?? '').trim()
  const uploadSourcemaps = Boolean(
    sentryAuthToken && sentryOrg && sentryProject && /^[A-Za-z0-9._-]{1,60}$/.test(releaseId),
  )

  return {
    base: process.env.FIGMA_PUBLIC_URL ? `${process.env.FIGMA_PUBLIC_URL}/` : '/',
    // Consumed by src/lib/errorReporting.ts. A literal in the source would be a build that lies
    // about which commit it is; this is the only definition.
    define: {
      __APP_RELEASE__: JSON.stringify(releaseId),
      // The bundle's own version, stamped at build time. The OTA publisher records the same number
      // from package.json, so "what is installed" and "what was published" cannot drift.
      __APP_VERSION__: JSON.stringify(appPackage.version),
    },
    build: {
      sourcemap: uploadSourcemaps ? 'hidden' : emitSourcemaps ? 'inline' : false,
      minify: !emitSourcemaps,
    },
    plugins: [
      react(),
      tailwindcss(),
      ...(uploadSourcemaps
        ? [
            sentryVitePlugin({
              org: sentryOrg,
              project: sentryProject,
              authToken: sentryAuthToken,
              telemetry: false,
              release: { name: `agrishop-app@${releaseId}` },
              sourcemaps: { filesToDeleteAfterUpload: ['./dist/**/*.map'] },
              errorHandler: (error) => {
                console.warn(
                  `[Sentry] source maps were NOT uploaded, so stack traces will be minified: ${error.message}`,
                )
              },
            }),
          ]
        : []),
      environmentGate(mode, isPreview === true),
      figmaSiteConfiguration(siteConfiguration),
      figmaErrorOverlayReplay(),
      figmaReactRefreshBoundaryFallback(),
      figmaMakeKitPlugin({ storiesGlob: '/src/**/*.stories.{ts,tsx,js,jsx}' }),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: parseInt(process.env.PORT || '8443'),
      strictPort: true,
      watch: { ignored: ['**/.figma/**'] },
      // Development only. The app's entry imports the router, and the router imports every
      // admin screen, so a cold visit asked Vite to compile about 250 modules one request
      // at a time and painted after 19 seconds. Warming the entry graph while the server
      // starts moves that work out of the first visit. It changes no module and no runtime
      // behaviour: the same files are served, only earlier.
      warmup: { clientFiles: ['./src/main.tsx', './src/index.css'] },
    },
    preview: {
      host: '0.0.0.0',
      port: parseInt(process.env.PORT || '8443'),
    },
  }
})

/**
 * Refuse to produce a build whose environment is unnamed, unknown, or pointed at the wrong
 * project.
 *
 * The app also asserts this at start-up (src/lib/envGuard.ts), but start-up is too late for the
 * dangerous cases: a release APK or a Vercel production deploy should never come into existence
 * in the first place. Failing here means the broken artifact is never created, so nothing can
 * ship it by accident afterwards.
 *
 * The gate runs for BOTH commands. A build must refuse to produce a mis-targeted artifact, and
 * the dev server must refuse to start mis-targeted or with the local stack stopped.
 */
function environmentGate(mode: string, isPreview: boolean): Plugin {
  return {
    name: 'agrishop-environment-gate',
    // No `apply` filter: build AND serve both need the decision below.
    async configResolved(config) {
      // `loadEnv` is exactly what the app's own `import.meta.env` is built from, so the build is
      // judged on the same values the bundle will carry.
      const env = loadEnv(mode, process.cwd(), 'VITE_')
      const verdict = resolveEnvironment(readEnvironmentInput(env))

      if (!verdict.ok) {
        throw new Error(
          `\n\n[ENVIRONMENT GATE] Refusing to ${config.command === 'build' ? 'build' : 'start the server'}.\n\n` +
            `  ${verdict.code}\n  ${verdict.message}\n\n` +
            `  ${config.command === 'build' ? 'Build' : 'Dev server'} mode: ${mode}\n` +
            `  VITE_APP_ENV: ${env.VITE_APP_ENV ?? '(unset)'}\n` +
            `  VITE_OTP_DELIVERY: ${env.VITE_OTP_DELIVERY ?? '(unset)'}\n` +
            `  VITE_SUPABASE_URL: ${env.VITE_SUPABASE_URL ?? '(unset)'}\n\n` +
            `  Set the variables for THIS environment (see .env.example). Do not point one\n` +
            `  environment at another environment's project, and never fall back to production.\n\n`,
        )
      }

      // Ordinary development — Vite mode "development", what npm run dev uses — is the stack on
      // this machine, and nothing else. The contract above already refuses a *development*
      // configuration pointed at a hosted project; these rules close the two remaining shapes:
      // a default-mode server explicitly configured as another environment, and a local stack
      // that is not running.
      if (config.command === 'serve' && !isPreview && mode === 'development') {
        if (verdict.environment !== 'development') {
          throw new Error(
            `\n\n[ENVIRONMENT GATE] Refusing to start the development server.\n\n` +
              `  This is Vite's ordinary development mode, but the resolved environment is\n` +
              `  "${verdict.environment}" (project ${verdict.projectId}). Ordinary development\n` +
              `  serves only the local Supabase stack on this machine.\n\n` +
              `  To serve QA on purpose, name it:  npx vite --mode qa\n` +
              `  Runbook: docs/LOCAL_DEVELOPMENT.md\n\n`,
          )
        }
        const unreachable = await localStackUnreachableReason(env.VITE_SUPABASE_URL ?? '')
        if (unreachable) {
          throw new Error(
            `\n\n[ENVIRONMENT GATE] Refusing to start the development server.\n\n` +
              `  The local Supabase stack is not answering: ${unreachable}\n` +
              `  Expected it at ${env.VITE_SUPABASE_URL ?? '(unset)'} (VITE_SUPABASE_URL).\n\n` +
              `  Start it with:   npm run local:db -- up\n` +
              `  First run only:  npm run local:db -- init  &&  npm run local:db -- seed\n` +
              `  Runbook: docs/LOCAL_DEVELOPMENT.md\n\n` +
              `  Ordinary development reads and writes only the stack on this machine; it will\n` +
              `  not fall back to staging or production.\n\n`,
          )
        }
      }

      console.log(
        `[EnvGuard] ${config.command === 'build' ? 'building' : 'serving'} ${verdict.environment.toUpperCase()} → ${verdict.projectId} ` +
          `(otp: ${verdict.otpDelivery}${verdict.credentialsCrossChecked ? ', key verified' : ''})`,
      )
    },
  }
}

type FigmaSiteConfiguration = {
  title?: string
  description?: string
  language?: string
  robots?: {
    index?: boolean
  }
  icons?: {
    icon?: string
  }
  openGraph?: {
    image?: string
  }
  analytics?: {
    googleAnalyticsId?: string
  }
  customScripts?: {
    headStart?: string
    headEnd?: string
    bodyStart?: string
    bodyEnd?: string
  }
  accessibility?: {
    addBypassLinks?: boolean
  }
}

/** Applies /.figma/make/site.json to the generated document shell. */
function figmaSiteConfiguration(config: FigmaSiteConfiguration): Plugin {
  function sanitizeHtmlValue(value: string | undefined): string {
    return value?.replace(/[^a-zA-Z0-9_-]/g, '') || ''
  }
  function escapeHtmlText(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  }
  function replaceHtmlCommentSlot(html: string, slotName: string, content: string): string {
    return html.replace(`<!-- ${slotName} -->`, content)
  }

  const title = config.title ?? "Figma Make App"
  const description = config.description ?? ''
  const favicon = config.icons?.icon ?? ''
  const socialImage = config.openGraph?.image ?? ''
  const language = sanitizeHtmlValue(config.language) || 'en'
  const googleAnalyticsId = sanitizeHtmlValue(config.analytics?.googleAnalyticsId)
  const headStart = config.customScripts?.headStart ?? ''
  const headEnd = config.customScripts?.headEnd ?? ''
  const bodyStart = config.customScripts?.bodyStart ?? ''
  const bodyEnd = config.customScripts?.bodyEnd ?? ''
  const robotsTxt = config.robots?.index === false ? 'User-agent: *\nDisallow: /\n' : ''

  return {
    name: 'figma-site-configuration',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!robotsTxt || req.url?.split('?')[0] !== '/robots.txt') return next()

        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        res.end(robotsTxt)
      })
    },
    generateBundle() {
      if (!robotsTxt) return

      this.emitFile({
        type: 'asset',
        fileName: 'robots.txt',
        source: robotsTxt,
      })
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        let result = html
        result = replaceHtmlCommentSlot(result, 'figma:lang', language)
        result = replaceHtmlCommentSlot(result, 'figma:title', escapeHtmlText(title))
        result = replaceHtmlCommentSlot(result, 'figma:head-start', headStart)
        result = replaceHtmlCommentSlot(result, 'figma:head-end', headEnd)
        result = replaceHtmlCommentSlot(result, 'figma:body-start', bodyStart)
        result = replaceHtmlCommentSlot(result, 'figma:body-end', bodyEnd)

        const tags: HtmlTagDescriptor[] = []
        if (description) {
          tags.push({ tag: 'meta', attrs: { name: 'description', content: description }, injectTo: 'head' })
        }
        if (config.robots?.index === false) {
          tags.push({ tag: 'meta', attrs: { name: 'robots', content: 'noindex, nofollow' }, injectTo: 'head' })
        }
        if (favicon) {
          tags.push({ tag: 'link', attrs: { rel: 'icon', href: favicon }, injectTo: 'head' })
        }
        if (title) {
          tags.push({ tag: 'meta', attrs: { property: 'og:title', content: title }, injectTo: 'head' })
        }
        if (description) {
          tags.push({ tag: 'meta', attrs: { property: 'og:description', content: description }, injectTo: 'head' })
        }
        if (socialImage) {
          tags.push(
            { tag: 'meta', attrs: { property: 'og:image', content: socialImage }, injectTo: 'head' },
            { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' }, injectTo: 'head' },
            { tag: 'meta', attrs: { name: 'twitter:image', content: socialImage }, injectTo: 'head' },
          )
        }

        if (googleAnalyticsId) {
          tags.push(
            {
              tag: 'script',
              attrs: {
                async: true,
                src: `https://www.googletagmanager.com/gtag/js?id=${googleAnalyticsId}`,
              },
              injectTo: 'head',
            },
            {
              tag: 'script',
              children: `
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
  gtag('config', ${JSON.stringify(googleAnalyticsId)});
`,
              injectTo: 'head',
            },
          )
        }

        if (config.accessibility?.addBypassLinks) {
          tags.push(
            {
              tag: 'style',
              children: `
  .figma-bypass-link {
    position: fixed;
    top: 8px;
    left: 8px;
    z-index: 2147483647;
    transform: translateY(-150%);
    border-radius: 6px;
    background: #111827;
    color: #fff;
    padding: 8px 12px;
    font: 600 14px/1.2 system-ui, sans-serif;
    text-decoration: none;
  }
  .figma-bypass-link:focus {
    transform: translateY(0);
  }
`,
              injectTo: 'head',
            },
            {
              tag: 'a',
              attrs: { class: 'figma-bypass-link', href: '#root' },
              children: 'Skip to content',
              injectTo: 'body-prepend',
            },
          )
        }

        return {
          html: result,
          tags,
        }
      },
    },
  }
}

/**
 * Replay the most recent build error to clients that connect after
 * it was first broadcast. Vite buffers an error payload only while
 * no clients are connected and clears the buffer on the first
 * reconnect (see `bufferedMessage` in `createWebSocketServer`), so
 * if the preview iframe reloads after Vite already delivered an
 * error to a live socket, the new socket misses the payload and
 * the overlay stays hidden even though the build is still broken.
 * We intercept `ws.send` to remember the latest error and replay
 * it on every new connection; the cache clears on a successful
 * `update` or `full-reload` so a stale overlay can't survive a
 * fixed build.
 */
function figmaErrorOverlayReplay(): Plugin {
  return {
    name: 'figma-error-overlay-replay',
    apply: 'serve',
    configureServer(server) {
      let lastError: object | null = null

      const origSend = server.ws.send.bind(server.ws) as (...args: any[]) => void
      server.ws.send = ((...args: any[]) => {
        const payload = args[0]
        if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
          const type = (payload as { type?: string }).type
          if (type === 'error') {
            lastError = payload as object
          } else if (type === 'update' || type === 'full-reload') {
            lastError = null
          }
        }
        return origSend(...args)
      }) as typeof server.ws.send

      server.ws.on('connection', (socket) => {
        if (lastError !== null) {
          socket.send(JSON.stringify(lastError))
        }
      })
    },
  }
}

/**
 * Reload when a module that previously defined a React Refresh boundary stops
 * defining one. This happens when an agent moves a component into a new file
 * and replaces the old module with a re-export:
 *
 *   export { default } from './app/App'
 *
 * Vite otherwise accepts the update using the previous module's HMR boundary,
 * but the re-export-only transform no longer registers a replacement for the
 * mounted component family. React reports a successful refresh while leaving
 * the old tree mounted until the page is reloaded.
 */
function figmaReactRefreshBoundaryFallback(): Plugin {
  const hadRefreshBoundary = new Map<string, boolean>()
  let sendFullReload: (() => void) | null = null

  return {
    name: 'figma-react-refresh-boundary-fallback',
    apply: 'serve',
    enforce: 'post',
    configureServer(server) {
      sendFullReload = () => server.ws.send({ type: 'full-reload', path: '*' })
    },
    transform(code, id) {
      if (!/\.[jt]sx?(?:\?|$)/.test(id) || id.includes('/node_modules/')) return null

      const moduleId = id.split('?')[0] ?? id
      const hasRefreshBoundary = code.includes('registerExportsForReactRefresh')
      const previousHadRefreshBoundary = hadRefreshBoundary.get(moduleId)
      hadRefreshBoundary.set(moduleId, hasRefreshBoundary)

      if (previousHadRefreshBoundary && !hasRefreshBoundary) {
        queueMicrotask(() => sendFullReload?.())
      }

      return null
    },
  }
}

/**
 * Serves a blank render-target page at /.figma/make/kit.html that
 * the Figma preview script drives directly. The page exposes a
 * registry of every file matching `storiesGlob` on
 * window.__FIGMA__.stories so the design surface can dynamically
 * import + mount each entry into its own grid view.
 *
 * Dev-only: `apply: 'serve'` gates the plugin to `vite dev`. Prod
 * builds (`vite build`) skip it entirely so the route doesn't leak
 * into shipped bundles.
 */
function figmaMakeKitPlugin(options: { storiesGlob: string | string[] }): Plugin {
  const storiesGlob = Array.isArray(options.storiesGlob) ? options.storiesGlob : [options.storiesGlob]
  const ROUTE = '/.figma/make/kit.html'
  const VIRTUAL_ID = 'virtual:figma-stories'
  const RESOLVED_ID = '\0' + VIRTUAL_ID
  const STORIES_MODULE = `export const stories = import.meta.glob(${JSON.stringify(storiesGlob)})`
  const HTML_BOOTSTRAP = `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body>
<div id="figma-make-kit-root"></div>
<script type="module">
  import { stories } from 'virtual:figma-stories'
  window.__FIGMA__ = Object.assign(window.__FIGMA__ ?? {}, { stories })
  window.dispatchEvent(new CustomEvent('figma.ready'))
</script>
</body>
</html>`

  return {
    name: 'figma-make-kit',
    apply: 'serve',
    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_ID
      return null
    },
    load(id) {
      if (id !== RESOLVED_ID) return null
      return STORIES_MODULE
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url || ''
        if (url.split('?')[0] !== ROUTE) return next()

        try {
          res.setHeader('Content-Type', 'text/html')
          res.end(await server.transformIndexHtml(url, HTML_BOOTSTRAP))
        } catch (err) {
          next(err as Error)
        }
      })
    },
  }
}
