// Renders a component that draws links, which need a router around them.

import type { ReactElement } from 'react'
import { render, type RenderResult } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

export function renderInRouter(ui: ReactElement): RenderResult {
  return render(ui, { wrapper: MemoryRouter })
}
