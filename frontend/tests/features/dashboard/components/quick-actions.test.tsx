/**
 * QuickActions Section Tests
 *
 * V-DASH-01, V-DASH-02: Dashboard Quick Actions section
 *
 * Tests for QuickActions component per design decisions and wireframes:
 * - DASH-3: Quick Actions section with common workflows
 *
 * Section contains:
 * - "Quick Actions" header
 * - 3 action cards: New Test, Run Regression, View Reports
 *
 * Component: frontend/src/components/dashboard/quick-actions.tsx
 */

import { describe, it, expect } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QuickActions } from '@/features/dashboard/components/quick-actions'
import { address, renderAt } from '../../../utils/address-router'
import { renderInRouter as render } from '../../../utils/render-in-router'

describe('QuickActions Section', () => {
  describe('Basic Rendering', () => {
    it('renders section container', () => {
      render(<QuickActions />)
      expect(screen.getByTestId('quick-actions-section')).toBeInTheDocument()
    })

    it('renders section header', () => {
      render(<QuickActions />)
      expect(screen.getByText('Quick Actions')).toBeInTheDocument()
    })

    it('header is an h2 element', () => {
      render(<QuickActions />)
      expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
        'Quick Actions'
      )
    })
  })

  describe('Default Actions (Populated State)', () => {
    it.each([
      ['New Test', 'quick-action-new-test'],
      ['Run Regression', 'quick-action-run-regression'],
      ['View Reports', 'quick-action-view-reports'],
    ])('renders %s action', (_label, testId) => {
      render(<QuickActions />)
      expect(screen.getByTestId(testId)).toBeInTheDocument()
    })

    it('New Test action has correct content', () => {
      render(<QuickActions />)
      const action = screen.getByTestId('quick-action-new-test')
      expect(action).toHaveTextContent(/New Test/i)
      expect(action).toHaveTextContent(/Create/i)
    })

    it('Run Regression action has correct content', () => {
      render(<QuickActions />)
      const action = screen.getByTestId('quick-action-run-regression')
      expect(action).toHaveTextContent(/Run Regression/i)
      expect(action).toHaveTextContent(/Execute/i)
    })

    it('View Reports action has correct content', () => {
      render(<QuickActions />)
      const action = screen.getByTestId('quick-action-view-reports')
      expect(action).toHaveTextContent(/View Reports/i)
      expect(action).toHaveTextContent(/Analyze/i)
    })

    it('renders exactly 3 action cards in populated state', () => {
      render(<QuickActions />)
      const actions = screen.getAllByTestId(/^quick-action-/)
      expect(actions).toHaveLength(3)
    })

  })

  describe('Section Styling', () => {
    it('section has flex layout', () => {
      render(<QuickActions />)
      const section = screen.getByTestId('quick-actions-section')
      expect(section).toHaveClass('flex')
      expect(section).toHaveClass('flex-col')
    })

    it.each([
      ['card element has card styling', 'card'],
      ['card element has rounded corners', 'rounded-lg'],
      ['card element has border', 'border'],
      ['card element has card background', 'bg-card'],
      ['card element has no outer padding', 'p-0'],
    ])('%s', (_name, className) => {
      render(<QuickActions />)
      const section = screen.getByTestId('quick-actions-section')
      const card = section.querySelector('.card')
      expect(card).toHaveClass(className)
    })
  })

  describe('Header Styling', () => {
    it('header is outside card as h2 element', () => {
      render(<QuickActions />)
      const header = screen.getByText('Quick Actions')
      expect(header.tagName).toBe('H2')
    })

    it('header has font-medium weight', () => {
      render(<QuickActions />)
      const header = screen.getByText('Quick Actions')
      expect(header).toHaveClass('font-medium')
    })

    it('header has base text size', () => {
      render(<QuickActions />)
      const header = screen.getByText('Quick Actions')
      expect(header).toHaveClass('text-base')
    })
  })

  describe('Grid Layout', () => {
    it.each([
      ['actions container has grid layout', 'grid'],
      ['grid has gap between cards', 'gap-4'],
      ['grid container has padding', 'p-4'],
    ])('%s', (_name, className) => {
      render(<QuickActions />)
      const container = screen
        .getByTestId('quick-actions-section')
        .querySelector('[data-actions-grid]')
      expect(container).toHaveClass(className)
    })

    it('grid has responsive columns for 3 actions', () => {
      render(<QuickActions />)
      const container = screen
        .getByTestId('quick-actions-section')
        .querySelector('[data-actions-grid]')
      expect(container).toHaveClass('grid-cols-1')
      expect(container).toHaveClass('sm:grid-cols-3')
    })
  })

  describe('Action links (REQ-5.2.1.5)', () => {
    it.each([
      ['New Test', '/tests/new'],
      ['Run Regression', '/regressions'],
      ['View Reports', '/reports'],
    ])('%s is a link to its page', (name, href) => {
      render(<QuickActions />)
      expect(screen.getByRole('link', { name })).toHaveAttribute('href', href)
    })
  })

  describe('Action Icons', () => {
    it.each([
      ['New Test', 'plus', 'quick-action-new-test'],
      ['Run Regression', 'play', 'quick-action-run-regression'],
      ['View Reports', 'bar-chart', 'quick-action-view-reports'],
    ])('%s has %s icon', (_label, icon, testId) => {
      render(<QuickActions />)
      const action = screen.getByTestId(testId)
      const actionIcon = action.querySelector('[data-action-icon]')
      expect(actionIcon).toHaveAttribute('data-icon-name', icon)
    })

  })

  describe('Action Order', () => {
    it('actions are in expected order: New Test, Run Regression, View Reports', () => {
      render(<QuickActions />)
      const actions = screen.getAllByTestId(/^quick-action-/)
      expect(actions[0]).toHaveAttribute('data-testid', 'quick-action-new-test')
      expect(actions[1]).toHaveAttribute(
        'data-testid',
        'quick-action-run-regression'
      )
      expect(actions[2]).toHaveAttribute(
        'data-testid',
        'quick-action-view-reports'
      )
    })

  })

  describe('Loading State', () => {
    it('renders skeletons when loading', () => {
      render(<QuickActions loading />)
      const skeletons = screen
        .getByTestId('quick-actions-section')
        .querySelectorAll('[data-skeleton]')
      expect(skeletons.length).toBeGreaterThan(0)
    })

    it('renders expected number of skeleton cards', () => {
      render(<QuickActions loading />)
      const skeletons = screen
        .getByTestId('quick-actions-section')
        .querySelectorAll('[data-skeleton-card]')
      expect(skeletons).toHaveLength(3)
    })

    it('hides action cards when loading', () => {
      render(<QuickActions loading />)
      expect(screen.queryAllByTestId(/^quick-action-/)).toHaveLength(0)
    })

    it('sets aria-busy on container when loading', () => {
      render(<QuickActions loading />)
      expect(screen.getByTestId('quick-actions-section')).toHaveAttribute(
        'aria-busy',
        'true'
      )
    })
  })

  describe('Custom Styling', () => {
    it('applies additional className', () => {
      render(<QuickActions className="custom-class" />)
      expect(screen.getByTestId('quick-actions-section')).toHaveClass(
        'custom-class'
      )
    })

    it('merges className with base classes', () => {
      render(<QuickActions className="custom-class" />)
      const section = screen.getByTestId('quick-actions-section')
      // Section has flex layout classes, card class is on internal div
      expect(section).toHaveClass('flex')
      expect(section).toHaveClass('custom-class')
      // Verify card class is on internal card element
      expect(section.querySelector('.card')).toBeInTheDocument()
    })
  })

  describe('Accessibility', () => {
    it('section has region role', () => {
      render(<QuickActions />)
      expect(screen.getByRole('region')).toBeInTheDocument()
    })

    it('section has accessible name from header', () => {
      render(<QuickActions />)
      expect(
        screen.getByRole('region', { name: 'Quick Actions' })
      ).toBeInTheDocument()
    })

    it('all action cards are links', () => {
      render(<QuickActions />)
      const links = screen.getAllByRole('link')
      expect(links.length).toBeGreaterThanOrEqual(3)
    })

    it('action cards have accessible names', () => {
      render(<QuickActions />)
      expect(
        screen.getByRole('link', { name: /New Test/i })
      ).toBeInTheDocument()
      expect(
        screen.getByRole('link', { name: /Run Regression/i })
      ).toBeInTheDocument()
      expect(
        screen.getByRole('link', { name: /View Reports/i })
      ).toBeInTheDocument()
    })
  })

  describe('Transitions', () => {
    it('applies transition for content changes', () => {
      render(<QuickActions />)
      const section = screen.getByTestId('quick-actions-section')
      // Transition class is on the card element inside the section
      const card = section.querySelector('.card')
      expect(card).toHaveClass('transition-opacity')
    })

    it('respects reduced-motion preference', () => {
      render(<QuickActions />)
      const section = screen.getByTestId('quick-actions-section')
      // Motion-reduce class is on the card element inside the section
      const card = section.querySelector('.card')
      expect(card).toHaveClass('motion-reduce:transition-none')
    })
  })

  describe('Disabled Actions', () => {
    it('can disable specific actions', () => {
      render(<QuickActions disabledActions={['run-regression']} />)
      const action = screen.getByTestId('quick-action-run-regression')
      expect(action).toHaveAttribute('aria-disabled', 'true')
    })

    it('disabled actions have reduced opacity', () => {
      render(<QuickActions disabledActions={['run-regression']} />)
      const action = screen.getByTestId('quick-action-run-regression')
      expect(action).toHaveClass('opacity-50')
    })

    it('disabled actions are not clickable', async () => {
      const user = userEvent.setup()
      const { router } = renderAt(
        <QuickActions disabledActions={['run-regression']} />,
        '/dashboard',
        ['/dashboard'],
      )
      await user.click(screen.getByTestId('quick-action-run-regression'))

      expect(address(router)).toBe('/dashboard')
    })

    it('multiple actions can be disabled', () => {
      render(
        <QuickActions disabledActions={['run-regression', 'view-reports']} />
      )
      expect(
        screen.getByTestId('quick-action-run-regression')
      ).toHaveAttribute('aria-disabled', 'true')
      expect(screen.getByTestId('quick-action-view-reports')).toHaveAttribute(
        'aria-disabled',
        'true'
      )
    })
  })
})
