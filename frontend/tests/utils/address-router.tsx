// A page or a hook under a router whose address a test can read and step through (REQ-5.2.1.5).

import type { ReactNode } from 'react'
import { act, render } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'

type AddressRouter = ReturnType<typeof createMemoryRouter>

/** The query of the address on screen. */
export const query = (router: AddressRouter) => new URLSearchParams(router.state.location.search)

export const address = (router: AddressRouter) =>
  `${router.state.location.pathname}${router.state.location.search}`

/** Steps the history as the browser's Back (-1) and Forward (1) buttons do. */
export async function step(router: AddressRouter, delta: number): Promise<void> {
  await act(async () => {
    await router.navigate(delta)
  })
}

/** Renders a page at the last of these addresses; every other address shows an empty page. */
export function renderAt(
  page: ReactNode,
  path: string,
  entries: string[],
  wrap: (router: ReactNode) => ReactNode = (router) => router,
) {
  const router = createMemoryRouter(
    [
      { path, element: page },
      { path: '*', element: <div data-testid="other-page" /> },
    ],
    { initialEntries: entries },
  )
  return { ...render(<>{wrap(<RouterProvider router={router} />)}</>), router }
}

/** Runs a hook at an address and keeps its last result. */
export function renderHookAt<T>(useHook: () => T, entry: string) {
  const result = { current: undefined as unknown as T }
  function Probe(): ReactNode {
    result.current = useHook()
    return null
  }
  return { ...renderAt(<Probe />, '/list', [entry]), result }
}
