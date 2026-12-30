/** The hint on an empty canvas, the same in a Test and in a Function (REQ-5.2.1.21). */

import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'

interface StoreShape {
  drillPath: Array<{ nodeId: string; label: string }>
}

const mockStore: StoreShape = { drillPath: [] }

vi.mock('@/features/workbench/stores/workflow-store', () => ({
  useWorkflowStore: (selector?: (s: StoreShape) => unknown) =>
    selector ? selector(mockStore) : mockStore,
}))

vi.mock('@xyflow/react', () => ({
  Handle: () => null,
  Position: { Top: 'top' },
}))

import { OnboardingNodeFlow } from '@/features/workbench/common/canvas/empty-state/onboarding-node-flow'

const HINT = 'Drag a Block from the palette or press Ctrl+Space.'

describe('OnboardingNodeFlow', () => {
  it.each([
    ['an empty Test', []],
    ['an empty Function', [{ nodeId: 'fn-1', label: 'Function_1' }]],
  ])('shows the one hint on %s', (_canvas, drillPath) => {
    mockStore.drillPath = drillPath
    render(<OnboardingNodeFlow />)

    expect(screen.getByTestId('onboarding-hint')).toHaveTextContent(HINT)
    expect(screen.getByTestId('onboarding-hint').textContent).not.toMatch(/plugin/i)
  })
})
