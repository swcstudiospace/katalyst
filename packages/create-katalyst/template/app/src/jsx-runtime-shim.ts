import React from 'react'

/**
 * The automatic JSX runtime surface (jsx / jsxs / Fragment),
 * implemented over the shared React instance.
 *
 * Why this exists: @empjs/share maps `react/jsx-runtime` to the
 * EMP_ADAPTER_REACT global, but the @empjs/libs-18 UMD behind that
 * global exposes only { React, ReactDOM } — no jsx-runtime
 * exports — so every bundled component crashed on first render
 * with "(0, jsx) is not a function" in a real browser (found by
 * SPE-46318, the first real-browser run of the production build).
 * emp-config.ts rewrites `react/jsx-runtime` requests to this
 * shim via NormalModuleReplacementPlugin; React 18's own
 * jsx-runtime is createElement plus key extraction, which is
 * exactly what is implemented here over the shared React.
 */
export const Fragment = React.Fragment

type ShimProps = Record<string, unknown> | null | undefined

function create(type: unknown, props: ShimProps, key?: string): React.ReactElement {
  const config: Record<string, unknown> = { ...(props ?? {}) }
  if (key !== undefined) config.key = key
  return React.createElement(type as React.ElementType, config)
}

export const jsx = create
export const jsxs = create
export const jsxDEV = create
