// @swcstudio/ui — root entry.
//
// Component subpaths (./magic/*, ./aceternity/*) are imported directly and
// intentionally NOT re-exported here, so apps only bundle what they use.
// The root only carries the shared motion helpers; design tokens ship as
// the ./tokens.css subpath (plain CSS custom properties, no JS).

export * from './lib/anime.js'
