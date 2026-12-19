import { isDevEnv } from '@swcstudio/react'
import { createRootRoute, createRoute, createRouter, Link, Outlet } from '@tanstack/react-router'
import { TanStackRouterDevtools } from '@tanstack/react-router-devtools'
import markUrl from './assets/brand/mark-192.png'
import { DOCS_SITE_URL, GITHUB_ISSUES_URL, GITHUB_REPO_URL } from './lib/site'
import CommunityPage from './pages/CommunityPage'
import DocsPage from './pages/DocsPage'
import FeatureAreaPage from './pages/FeatureAreaPage'
import FeaturesPage from './pages/FeaturesPage'
import HomePage from './pages/HomePage'
import ShowcasePage from './pages/ShowcasePage'

/** The studio's GitHub organisation page, derived from the repo URL. */
const STUDIO_GITHUB_URL = GITHUB_REPO_URL.replace(/\/katalyst$/, '')

function RootLayout() {
  return (
    <div className="content">
      <header className="mkt-header">
        <span className="brand">
          <img className="brand-mark" src={markUrl} alt="Katalyst logo" width={30} height={30} />
          <span className="brand-name">Katalyst</span>
        </span>
        <nav className="mkt-nav" aria-label="Marketing">
          <Link
            to="/"
            activeOptions={{ exact: true }}
            activeProps={{ className: 'nav-pill nav-active' }}
            className="nav-pill"
          >
            Home
          </Link>
          <Link
            to="/features"
            activeProps={{ className: 'nav-pill nav-active' }}
            className="nav-pill"
          >
            Features
          </Link>
          <Link
            to="/showcase"
            activeProps={{ className: 'nav-pill nav-active' }}
            className="nav-pill"
          >
            Showcase
          </Link>
          <a
            href={DOCS_SITE_URL}
            target="_blank"
            rel="noreferrer"
            className="nav-pill"
          >
            Docs
          </a>
          <Link
            to="/community"
            activeProps={{ className: 'nav-pill nav-active' }}
            className="nav-pill"
          >
            Community
          </Link>
        </nav>
        <a
          href={DOCS_SITE_URL}
          target="_blank"
          rel="noreferrer"
          className="mkt-button mkt-button-primary mkt-header-cta"
        >
          Docs{' '}
          <span className="mkt-button-arrow" aria-hidden="true">
            →
          </span>
        </a>
      </header>
      <Outlet />
      <footer className="mkt-footer">
        <div className="mkt-footer-grid">
          <div className="mkt-footer-brand">
            <span className="brand">
              <img
                className="brand-mark"
                src={markUrl}
                alt="Katalyst logo"
                width={30}
                height={30}
              />
              <span className="brand-name">Katalyst</span>
            </span>
            <p>
              Katalyst is built by Spectrum Web Co. This site is itself a Katalyst app — an EMP +
              Rspack build from <code className="mono">apps/marketing</code> in the framework repo,
              scene included.
            </p>
            <p className="mkt-social">
              <a
                className="mkt-social-tile"
                href={GITHUB_REPO_URL}
                target="_blank"
                rel="noreferrer"
              >
                GitHub
              </a>
              <a
                className="mkt-social-tile"
                href={STUDIO_GITHUB_URL}
                target="_blank"
                rel="noreferrer"
              >
                Spectrum Web Co
              </a>
            </p>
          </div>
          <nav className="mkt-footer-col" aria-label="Product">
            <h2 className="mkt-footer-heading mono">Product</h2>
            <a href="/features">Features</a>
            <a href="/showcase">Showcase</a>
            <a href="/features/multithreading">Multithreading</a>
            <a href="/features/full-stack">Full-stack adapters</a>
          </nav>
          <nav className="mkt-footer-col" aria-label="Docs">
            <h2 className="mkt-footer-heading mono">Docs</h2>
            <a href={DOCS_SITE_URL} target="_blank" rel="noreferrer">
              Documentation
            </a>
            <a href="/docs">Docs overview</a>
            <a href="/features/data-interface">Data &amp; interface</a>
            <a href="/features/validation-dx">Validation &amp; DX</a>
          </nav>
          <nav className="mkt-footer-col" aria-label="Community">
            <h2 className="mkt-footer-heading mono">Community</h2>
            <a href="/community">Community</a>
            <a href={GITHUB_REPO_URL} target="_blank" rel="noreferrer">
              GitHub
            </a>
            <a href={GITHUB_ISSUES_URL} target="_blank" rel="noreferrer">
              Issues
            </a>
          </nav>
        </div>
        <p className="mkt-footer-base mono">
          Katalyst — Spectrum Web Co · EMP + Rspack · Deno · Built with the framework it describes
        </p>
      </footer>
      {isDevEnv ? <TanStackRouterDevtools /> : null}
    </div>
  )
}

const rootRoute = createRootRoute({ component: RootLayout })

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: HomePage,
})

const featuresRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/features',
  component: FeaturesPage,
})

const multithreadingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/features/multithreading',
  component: () => <FeatureAreaPage slug="multithreading" />,
})

const fullStackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/features/full-stack',
  component: () => <FeatureAreaPage slug="full-stack" />,
})

const dataInterfaceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/features/data-interface',
  component: () => <FeatureAreaPage slug="data-interface" />,
})

const sceneMotionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/features/scene-motion',
  component: () => <FeatureAreaPage slug="scene-motion" />,
})

const serverDeployRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/features/server-deploy',
  component: () => <FeatureAreaPage slug="server-deploy" />,
})

const validationDxRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/features/validation-dx',
  component: () => <FeatureAreaPage slug="validation-dx" />,
})

const showcaseRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/showcase',
  component: ShowcasePage,
})

const docsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/docs',
  component: DocsPage,
})

const communityRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/community',
  component: CommunityPage,
})

const routeTree = rootRoute.addChildren([
  indexRoute,
  featuresRoute,
  multithreadingRoute,
  fullStackRoute,
  dataInterfaceRoute,
  sceneMotionRoute,
  serverDeployRoute,
  validationDxRoute,
  showcaseRoute,
  docsRoute,
  communityRoute,
])

export const router = createRouter({ routeTree })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
