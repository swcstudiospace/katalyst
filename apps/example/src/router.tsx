import { isDevEnv } from '@swcstudio/react'
import { createRootRoute, createRoute, createRouter, Link, Outlet } from '@tanstack/react-router'
import { TanStackRouterDevtools } from '@tanstack/react-router-devtools'
import markUrl from './assets/brand/mark-192.png'
import AboutPage from './pages/AboutPage'
import HomePage from './pages/HomePage'
import MultithreadingPage from './pages/MultithreadingPage'
import ShowcasePage from './pages/ShowcasePage'

function RootLayout() {
  return (
    <div className="content">
      <nav className="nav">
        <span className="brand">
          <img className="brand-mark" src={markUrl} alt="Katalyst logo" width={30} height={30} />
          <span className="brand-name">Katalyst</span>
        </span>
        <Link to="/" activeProps={{ className: 'nav-active' }}>
          Home
        </Link>
        <Link to="/showcase" activeProps={{ className: 'nav-active' }}>
          Showcase
        </Link>
        <Link to="/about" activeProps={{ className: 'nav-active' }}>
          About
        </Link>
        <Link to="/multithreading" activeProps={{ className: 'nav-active' }}>
          Multithreading
        </Link>
      </nav>
      <Outlet />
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

const showcaseRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/showcase',
  component: ShowcasePage,
})

const aboutRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/about',
  component: AboutPage,
})

const multithreadingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/multithreading',
  component: MultithreadingPage,
})

const routeTree = rootRoute.addChildren([
  indexRoute,
  showcaseRoute,
  aboutRoute,
  multithreadingRoute,
])

export const router = createRouter({ routeTree })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
