import { isDevEnv } from '@swcstudio/react'
import { createRootRoute, createRoute, createRouter, Link, Outlet } from '@tanstack/react-router'
import { TanStackRouterDevtools } from '@tanstack/react-router-devtools'
import markUrl from './assets/brand/mark-192.png'
import { GITHUB_REPO_URL } from './lib/site'
import CommunityPage from './pages/CommunityPage'
import DocsPage from './pages/DocsPage'
import FeaturesPage from './pages/FeaturesPage'
import HomePage from './pages/HomePage'
import ShowcasePage from './pages/ShowcasePage'

function RootLayout() {
  return (
    <div className="content">
      <nav className="nav" aria-label="Marketing">
        <span className="brand">
          <img className="brand-mark" src={markUrl} alt="Katalyst logo" width={30} height={30} />
          <span className="brand-name">Katalyst</span>
        </span>
        <Link to="/" activeProps={{ className: 'nav-active' }}>
          Home
        </Link>
        <Link to="/features" activeProps={{ className: 'nav-active' }}>
          Features
        </Link>
        <Link to="/showcase" activeProps={{ className: 'nav-active' }}>
          Showcase
        </Link>
        <Link to="/docs" activeProps={{ className: 'nav-active' }}>
          Docs
        </Link>
        <Link to="/community" activeProps={{ className: 'nav-active' }}>
          Community
        </Link>
        <a href={GITHUB_REPO_URL} target="_blank" rel="noreferrer">
          GitHub
        </a>
      </nav>
      <Outlet />
      <footer className="mkt-footer">
        <p>
          Katalyst is built by Spectrum Web Co. This site is itself a Katalyst app — an EMP + Rspack
          build from <code className="mono">apps/marketing</code> in the framework repo, scene
          included.
        </p>
        <p className="mkt-footer-links">
          <a href={GITHUB_REPO_URL} target="_blank" rel="noreferrer">
            GitHub
          </a>
          <a href="/docs">Documentation</a>
          <a href="/community">Community</a>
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
