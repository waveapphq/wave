/**
 * SettingsNav Component Tests
 *
 * REQ-5.2.1.42: Settings and preferences screen - Section navigation
 *
 * Tests for SettingsNav component per design decisions:
 * - SETTINGS-2: Sections: General, Environments, Variables, Network, MCP Server, WAVE Server, Backup, About
 * - SETTINGS-3: Selected: $blue10 bg, white text
 * - NET-1: Network is a collapsible parent with the SSH Hosts, Certificates and Proxy pages
 * - NET-10: Proxy is a parent under Network with the Setup and Blocks pages and no page of its own
 *
 * Component: frontend/src/features/settings/components/settings-nav.tsx
 */

import { beforeEach, describe, it, expect } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import {
  SettingsNav,
  isNetworkSection,
  type SettingsNavProps,
  type SettingsSection,
} from '@/features/settings/components/settings-nav'
import { useSettingsNavStore } from '@/features/settings/stores/settings-nav-store'

// ============================================================================
// Test Utilities
// ============================================================================

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>
}

/** The nav beside the address it leads to. */
function inRouter(nav: ReactElement) {
  return (
    <MemoryRouter initialEntries={['/start']}>
      {nav}
      <Where />
    </MemoryRouter>
  )
}

/** Every entry of the nav, page links and group headers, in order. */
const entries = () =>
  Array.from(screen.getByTestId('settings-sections').querySelectorAll<HTMLElement>('a, button'))

const where = () => screen.getByTestId('where').textContent

const navOn = (activeSection: SettingsSection) =>
  inRouter(<SettingsNav activeSection={activeSection} hrefFor={(section) => `/at/${section}`} />)

function renderSettingsNav(props: Partial<SettingsNavProps> = {}) {
  const defaultProps: SettingsNavProps = {
    activeSection: 'environments',
    hrefFor: (section) => `/at/${section}`,
    ...props,
  }
  return render(inRouter(<SettingsNav {...defaultProps} />))
}

// ============================================================================
// Tests
// ============================================================================

describe('SettingsNav', () => {
  // The groups' open state outlives a mount; each test starts as after a page load.
  beforeEach(() => {
    useSettingsNavStore.setState(useSettingsNavStore.getInitialState(), true)
  })

  describe('Structure', () => {
    it('renders nav container with correct testid', () => {
      renderSettingsNav()
      expect(screen.getByTestId('settings-sections')).toBeInTheDocument()
    })
  })

  describe('Section Items (SETTINGS-2)', () => {
    it('renders General section item', () => {
      renderSettingsNav()
      expect(screen.getByRole('button', { name: /General/i })).toBeInTheDocument()
    })

    it('renders Environments section item', () => {
      renderSettingsNav()
      expect(screen.getByRole('link', { name: /Environments/i })).toBeInTheDocument()
    })

    it('does not render an Integrations section item', () => {
      renderSettingsNav()
      expect(screen.queryByRole('button', { name: /Integrations/i })).not.toBeInTheDocument()
    })

    it('renders About section item', () => {
      renderSettingsNav()
      expect(screen.getByRole('link', { name: /About/i })).toBeInTheDocument()
    })

    it('renders Backup section item', () => {
      renderSettingsNav()
      expect(screen.getByRole('link', { name: /Backup/i })).toBeInTheDocument()
    })

    it('renders Variables section item', () => {
      renderSettingsNav()
      expect(screen.getByRole('link', { name: /Variables/i })).toBeInTheDocument()
    })

    it('renders MCP Server section item', () => {
      renderSettingsNav()
      expect(screen.getByRole('link', { name: /MCP Server/i })).toBeInTheDocument()
    })

    it('renders sections in correct order', () => {
      renderSettingsNav()
      const buttons = entries()
      expect(buttons[0]).toHaveTextContent(/General/i)
      expect(buttons[1]).toHaveTextContent(/Environments/i)
      expect(buttons[2]).toHaveTextContent(/Variables/i)
      expect(buttons[3]).toHaveTextContent(/Network/i)
      expect(buttons[4]).toHaveTextContent(/MCP Server/i)
      expect(buttons[5]).toHaveTextContent(/WAVE Server/i)
      expect(buttons[6]).toHaveTextContent(/Backup/i)
      expect(buttons[7]).toHaveTextContent(/About/i)
      expect(buttons).toHaveLength(8)
    })
  })

  describe('Active State (SETTINGS-3)', () => {
    it('Environments is highlighted when active', () => {
      renderSettingsNav({ activeSection: 'environments' })
      const environmentsButton = screen.getByRole('link', { name: /Environments/i })
      expect(environmentsButton).toHaveStyle({ backgroundColor: 'rgb(37, 99, 235)' })
      expect(environmentsButton).toHaveStyle({ color: 'rgb(255, 255, 255)' })
    })

    it('Variables is highlighted when active', () => {
      renderSettingsNav({ activeSection: 'variables' })
      const variablesButton = screen.getByRole('link', { name: /Variables/i })
      expect(variablesButton).toHaveStyle({ backgroundColor: 'rgb(37, 99, 235)' })
      expect(variablesButton).toHaveStyle({ color: 'rgb(255, 255, 255)' })
    })

    it('Backup is highlighted when active', () => {
      renderSettingsNav({ activeSection: 'backup' })
      const backupButton = screen.getByRole('link', { name: /Backup/i })
      expect(backupButton).toHaveStyle({ backgroundColor: 'rgb(37, 99, 235)' })
      expect(backupButton).toHaveStyle({ color: 'rgb(255, 255, 255)' })
    })

    it('About is highlighted when active', () => {
      renderSettingsNav({ activeSection: 'about' })
      const aboutButton = screen.getByRole('link', { name: /About/i })
      expect(aboutButton).toHaveStyle({ backgroundColor: 'rgb(37, 99, 235)' })
      expect(aboutButton).toHaveStyle({ color: 'rgb(255, 255, 255)' })
    })

    it('MCP Server is highlighted when active', () => {
      renderSettingsNav({ activeSection: 'mcp' })
      const mcpButton = screen.getByRole('link', { name: /MCP Server/i })
      expect(mcpButton).toHaveStyle({ backgroundColor: 'rgb(37, 99, 235)' })
      expect(mcpButton).toHaveStyle({ color: 'rgb(255, 255, 255)' })
    })

    it('inactive sections have default background', () => {
      renderSettingsNav({ activeSection: 'environments' })
      const aboutButton = screen.getByRole('link', { name: /About/i })
      expect(aboutButton).not.toHaveStyle({ backgroundColor: 'rgb(37, 99, 235)' })
    })

    it('only one section is active at a time', () => {
      renderSettingsNav({ activeSection: 'about' })
      const buttons = entries()
      const activeButtons = buttons.filter(
        (btn) => btn.style.backgroundColor === 'rgb(37, 99, 235)'
      )
      expect(activeButtons).toHaveLength(1)
    })
  })

  describe('Click Handlers', () => {
    it('Environments is a link to its page environments (REQ-5.2.1.5)', async () => {
      const { userEvent } = await import('@testing-library/user-event')
      const user = userEvent.setup()

      renderSettingsNav()
      await user.click(screen.getByRole('link', { name: /Environments/i }))

      expect(where()).toBe('/at/environments')
    })

    it('Variables is a link to its page variables (REQ-5.2.1.5)', async () => {
      const { userEvent } = await import('@testing-library/user-event')
      const user = userEvent.setup()

      renderSettingsNav()
      await user.click(screen.getByRole('link', { name: /Variables/i }))

      expect(where()).toBe('/at/variables')
    })

    it('Backup is a link to its page backup (REQ-5.2.1.5)', async () => {
      const { userEvent } = await import('@testing-library/user-event')
      const user = userEvent.setup()

      renderSettingsNav()
      await user.click(screen.getByRole('link', { name: /Backup/i }))

      expect(where()).toBe('/at/backup')
    })

    it('About is a link to its page about (REQ-5.2.1.5)', async () => {
      const { userEvent } = await import('@testing-library/user-event')
      const user = userEvent.setup()

      renderSettingsNav()
      await user.click(screen.getByRole('link', { name: /About/i }))

      expect(where()).toBe('/at/about')
    })

    it('MCP Server is a link to its page mcp (REQ-5.2.1.5)', async () => {
      const { userEvent } = await import('@testing-library/user-event')
      const user = userEvent.setup()

      renderSettingsNav()
      await user.click(screen.getByRole('link', { name: /MCP Server/i }))

      expect(where()).toBe('/at/mcp')
    })

    it('the active entry is a link too', async () => {
      const { userEvent } = await import('@testing-library/user-event')
      const user = userEvent.setup()

      renderSettingsNav({ activeSection: 'environments' })
      await user.click(screen.getByRole('link', { name: /Environments/i }))

      expect(where()).toBe('/at/environments')
    })
  })

  describe('Keyboard Navigation', () => {
    it('entries are focusable', () => {
      renderSettingsNav()
      const environmentsButton = screen.getByRole('link', { name: /Environments/i })
      environmentsButton.focus()
      expect(environmentsButton).toHaveFocus()
    })

    it('Enter opens the entry', async () => {
      const { userEvent } = await import('@testing-library/user-event')
      const user = userEvent.setup()

      renderSettingsNav()
      const environmentsButton = screen.getByRole('link', { name: /Environments/i })
      environmentsButton.focus()
      await user.keyboard('{Enter}')

      expect(where()).toBe('/at/environments')
    })

    it('Tab moves between entries', async () => {
      const { userEvent } = await import('@testing-library/user-event')
      const user = userEvent.setup()

      renderSettingsNav()
      const environmentsButton = screen.getByRole('link', { name: /Environments/i })
      environmentsButton.focus()
      await user.tab()

      expect(screen.getByRole('link', { name: /Variables/i })).toHaveFocus()
    })
  })

  describe('Accessibility', () => {
    it('active section has aria-current="page"', () => {
      renderSettingsNav({ activeSection: 'environments' })
      const environmentsButton = screen.getByRole('link', { name: /Environments/i })
      expect(environmentsButton).toHaveAttribute('aria-current', 'page')
    })

    it('inactive sections do not have aria-current', () => {
      renderSettingsNav({ activeSection: 'environments' })
      const aboutButton = screen.getByRole('link', { name: /About/i })
      expect(aboutButton).not.toHaveAttribute('aria-current')
    })

    it('group headers have type="button" to prevent form submission', () => {
      renderSettingsNav()
      const buttons = screen.getAllByRole('button')
      buttons.forEach((button) => {
        expect(button).toHaveAttribute('type', 'button')
      })
    })
  })

  describe('Icons', () => {
    it('General section has settings icon', () => {
      renderSettingsNav()
      const generalButton = screen.getByRole('button', { name: /General/i })
      expect(generalButton.querySelector('[data-testid="icon-settings"]')).toBeInTheDocument()
    })

    it('Environments section has globe icon', () => {
      renderSettingsNav()
      const environmentsButton = screen.getByRole('link', { name: /Environments/i })
      expect(environmentsButton.querySelector('[data-testid="icon-globe"]')).toBeInTheDocument()
    })

    it('Variables section has braces icon', () => {
      renderSettingsNav()
      const variablesButton = screen.getByRole('link', { name: /Variables/i })
      expect(variablesButton.querySelector('[data-testid="icon-braces"]')).toBeInTheDocument()
    })

    it('Backup section has archive icon', () => {
      renderSettingsNav()
      const backupButton = screen.getByRole('link', { name: /Backup/i })
      expect(backupButton.querySelector('[data-testid="icon-archive"]')).toBeInTheDocument()
    })

    it('About section has info icon', () => {
      renderSettingsNav()
      const aboutButton = screen.getByRole('link', { name: /About/i })
      expect(aboutButton.querySelector('[data-testid="icon-info"]')).toBeInTheDocument()
    })

    it('MCP Server section has bot icon', () => {
      renderSettingsNav()
      const mcpButton = screen.getByRole('link', { name: /MCP Server/i })
      expect(mcpButton.querySelector('[data-testid="icon-bot"]')).toBeInTheDocument()
    })
  })

  describe('Layout', () => {
    it('nav items are arranged vertically', () => {
      renderSettingsNav()
      const nav = screen.getByTestId('settings-sections')
      expect(nav).toHaveClass('flex-col')
    })

    it('nav items have consistent spacing', () => {
      renderSettingsNav()
      const nav = screen.getByTestId('settings-sections')
      expect(nav).toHaveClass('gap-1')
    })

    it('nav items fill width', () => {
      renderSettingsNav()
      entries().forEach((button) => {
        expect(button).toHaveClass('w-full')
      })
    })
  })

  describe('General group (SETTINGS-2)', () => {
    const PAGES = [
      ['Logging', 'general-logging'],
      ['Workbench', 'general-workbench'],
      ['Time Zone', 'general-time-zone'],
      ['Secret Masking', 'general-secret-masking'],
    ] as const
    const generalButton = () => screen.getByRole('button', { name: 'General' })
    const generalGroup = () => within(screen.getByRole('group', { name: 'General' }))

    it('is open on one of its pages and lists the four in order', () => {
      renderSettingsNav({ activeSection: 'general-logging' })
      expect(generalButton()).toHaveAttribute('aria-expanded', 'true')
      expect(generalGroup().getAllByRole('link').map((b) => b.textContent)).toEqual(PAGES.map(([name]) => name))
    })

    it.each(PAGES)('marks %s current and opens it on a click', async (name, id) => {
      renderSettingsNav({ activeSection: id })
      const page = generalGroup().getByRole('link', { name })
      expect(page).toHaveAttribute('aria-current', 'page')
      expect(generalButton()).not.toHaveAttribute('aria-current')
      await userEvent.click(page)
      expect(where()).toBe(`/at/${id}`)
    })

    it('has no page of its own: a click only closes and opens it, kept when Settings is left', async () => {
      const { unmount } = renderSettingsNav({ activeSection: 'general-logging' })
      expect(generalButton()).toHaveAttribute('aria-expanded', 'true')
      await userEvent.click(generalButton())
      expect(screen.queryByRole('group', { name: 'General' })).not.toBeInTheDocument()
      expect(where()).toBe('/start')
      unmount()
      renderSettingsNav({ activeSection: 'general-logging' })
      expect(generalButton()).toHaveAttribute('aria-expanded', 'false')
    })
  })

  describe('Network group (NET-1)', () => {
    const BLUE = 'rgb(37, 99, 235)'

    function networkButton() {
      return screen.getByRole('button', { name: 'Network' })
    }

    it('renders the Network parent between Variables and MCP Server', () => {
      renderSettingsNav()
      const labels = entries().map((b) => b.textContent)
      expect(labels.indexOf('Network')).toBe(labels.indexOf('Variables') + 1)
      expect(labels.indexOf('MCP Server')).toBe(labels.indexOf('Network') + 1)
    })

    it('shows the network icon on the Network parent', () => {
      renderSettingsNav()
      expect(networkButton().querySelector('svg.lucide-network')).toBeInTheDocument()
    })

    it('is collapsed when the active section is outside Network', () => {
      renderSettingsNav({ activeSection: 'environments' })
      expect(networkButton()).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByRole('group', { name: 'Network' })).not.toBeInTheDocument()
    })

    it('hides SSH Hosts and Certificates while collapsed', () => {
      renderSettingsNav({ activeSection: 'environments' })
      expect(screen.queryByRole('link', { name: 'SSH Hosts' })).not.toBeInTheDocument()
      expect(screen.queryByRole('link', { name: 'Certificates' })).not.toBeInTheDocument()
    })

    it('expands on click and shows the children in a group labeled "Network"', async () => {
      const user = userEvent.setup()
      renderSettingsNav({ activeSection: 'environments' })

      await user.click(networkButton())

      expect(networkButton()).toHaveAttribute('aria-expanded', 'true')
      const group = screen.getByRole('group', { name: 'Network' })
      expect(entries().filter((entry) => group.contains(entry)).map((entry) => entry.textContent)).toEqual([
        'SSH Hosts',
        'Certificates',
        'Proxy',
      ])
      expect(within(group).getByRole('button', { name: 'Proxy' })).toHaveAttribute('type', 'button')
    })

    it('points aria-controls at the child group', async () => {
      const user = userEvent.setup()
      renderSettingsNav({ activeSection: 'environments' })

      await user.click(networkButton())

      const group = screen.getByRole('group', { name: 'Network' })
      expect(group.id).not.toBe('')
      expect(networkButton()).toHaveAttribute('aria-controls', group.id)
    })

    it('collapses again on a second click', async () => {
      const user = userEvent.setup()
      renderSettingsNav({ activeSection: 'environments' })

      await user.click(networkButton())
      await user.click(networkButton())

      expect(networkButton()).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByRole('link', { name: 'SSH Hosts' })).not.toBeInTheDocument()
      expect(screen.queryByRole('link', { name: 'Certificates' })).not.toBeInTheDocument()
    })

    it('toggles only and never navigates', async () => {
      const user = userEvent.setup()
      renderSettingsNav({ activeSection: 'environments' })

      await user.click(networkButton())
      await user.click(networkButton())

      expect(where()).toBe('/start')
    })

    it('toggles with Enter and Space without navigating', async () => {
      const user = userEvent.setup()
      renderSettingsNav({ activeSection: 'environments' })

      networkButton().focus()
      await user.keyboard('{Enter}')
      expect(networkButton()).toHaveAttribute('aria-expanded', 'true')

      await user.keyboard(' ')
      expect(networkButton()).toHaveAttribute('aria-expanded', 'false')
      expect(where()).toBe('/start')
    })

    it('puts the expanded children in Tab order between Network and MCP Server', async () => {
      const user = userEvent.setup()
      renderSettingsNav({ activeSection: 'environments' })

      await user.click(networkButton())
      networkButton().focus()

      await user.tab()
      expect(screen.getByRole('link', { name: 'SSH Hosts' })).toHaveFocus()
      await user.tab()
      expect(screen.getByRole('link', { name: 'Certificates' })).toHaveFocus()
      await user.tab()
      expect(screen.getByRole('button', { name: 'Proxy' })).toHaveFocus()
      await user.tab()
      expect(screen.getByRole('link', { name: /MCP Server/i })).toHaveFocus()
    })

    it('SSH Hosts is a link to its page network-ssh-hosts (REQ-5.2.1.5)', async () => {
      const user = userEvent.setup()
      renderSettingsNav({ activeSection: 'environments' })

      await user.click(networkButton())
      await user.click(screen.getByRole('link', { name: 'SSH Hosts' }))

      expect(where()).toBe('/at/network-ssh-hosts')
    })

    it('Certificates is a link to its page network-certificates (REQ-5.2.1.5)', async () => {
      const user = userEvent.setup()
      renderSettingsNav({ activeSection: 'environments' })

      await user.click(networkButton())
      await user.click(screen.getByRole('link', { name: 'Certificates' }))

      expect(where()).toBe('/at/network-certificates')
    })

    it('is expanded with SSH Hosts current when SSH Hosts is the active section', () => {
      renderSettingsNav({ activeSection: 'network-ssh-hosts' })

      expect(networkButton()).toHaveAttribute('aria-expanded', 'true')
      const sshHosts = screen.getByRole('link', { name: 'SSH Hosts' })
      expect(sshHosts).toHaveAttribute('aria-current', 'page')
      expect(sshHosts).toHaveStyle({ backgroundColor: BLUE })
      expect(sshHosts).toHaveStyle({ color: 'rgb(255, 255, 255)' })
      expect(screen.getByRole('link', { name: 'Certificates' })).not.toHaveAttribute(
        'aria-current',
      )
    })

    it('is expanded with Certificates current when Certificates is the active section', () => {
      renderSettingsNav({ activeSection: 'network-certificates' })

      expect(networkButton()).toHaveAttribute('aria-expanded', 'true')
      const certificates = screen.getByRole('link', { name: 'Certificates' })
      expect(certificates).toHaveAttribute('aria-current', 'page')
      expect(certificates).toHaveStyle({ backgroundColor: BLUE })
      expect(screen.getByRole('link', { name: 'SSH Hosts' })).not.toHaveAttribute(
        'aria-current',
      )
    })

    it('does not highlight the Network parent while a child is active (SETTINGS-3)', () => {
      renderSettingsNav({ activeSection: 'network-ssh-hosts' })

      expect(networkButton()).not.toHaveAttribute('aria-current')
      expect(networkButton()).not.toHaveStyle({ backgroundColor: BLUE })
    })

    it('marks exactly one item active while a child is active', () => {
      renderSettingsNav({ activeSection: 'network-certificates' })

      const active = entries().filter((b) => b.style.backgroundColor === BLUE)
      expect(active).toHaveLength(1)
      expect(active[0]).toHaveTextContent('Certificates')
      expect(entries().filter((b) => b.hasAttribute('aria-current'))).toEqual(
        active,
      )
    })

    it('expands when the active section moves to a Network page', () => {
      const { rerender } = renderSettingsNav({ activeSection: 'general-logging' })
      expect(networkButton()).toHaveAttribute('aria-expanded', 'false')

      rerender(navOn('network-certificates'))

      expect(networkButton()).toHaveAttribute('aria-expanded', 'true')
      expect(screen.getByRole('link', { name: 'Certificates' })).toHaveAttribute(
        'aria-current',
        'page',
      )
    })

    it('stays expanded after moving from a Network page to another section', () => {
      const { rerender } = renderSettingsNav({ activeSection: 'network-ssh-hosts' })

      rerender(navOn('mcp'))

      expect(networkButton()).toHaveAttribute('aria-expanded', 'true')
      expect(screen.getByRole('link', { name: 'SSH Hosts' })).toBeInTheDocument()
    })

    it('stays expanded after the user expands it and moves to another section', async () => {
      const user = userEvent.setup()
      const { rerender } = renderSettingsNav({ activeSection: 'general-logging' })

      await user.click(networkButton())
      rerender(navOn('mcp'))

      expect(networkButton()).toHaveAttribute('aria-expanded', 'true')
    })

    it('keeps the user expanding it when Settings is left and opened again', async () => {
      const user = userEvent.setup()
      const { unmount } = renderSettingsNav({ activeSection: 'general-logging' })

      await user.click(networkButton())
      unmount()
      renderSettingsNav({ activeSection: 'about' })

      expect(networkButton()).toHaveAttribute('aria-expanded', 'true')
    })

    it('keeps the user collapsing it when Settings is left and opened again on a Network page', async () => {
      const user = userEvent.setup()
      const { unmount } = renderSettingsNav({ activeSection: 'network-ssh-hosts' })

      await user.click(networkButton())
      unmount()
      renderSettingsNav({ activeSection: 'network-ssh-hosts' })

      expect(networkButton()).toHaveAttribute('aria-expanded', 'false')
    })

    it('keeps an auto-opened group open when Settings is left from a Network page and opened again elsewhere', () => {
      const { unmount } = renderSettingsNav({ activeSection: 'network-certificates' })

      unmount()
      renderSettingsNav({ activeSection: 'general-logging' })

      expect(networkButton()).toHaveAttribute('aria-expanded', 'true')
    })

    it('collapses on click while a child is active, without navigating', async () => {
      const user = userEvent.setup()
      renderSettingsNav({ activeSection: 'network-ssh-hosts' })

      await user.click(networkButton())

      expect(networkButton()).toHaveAttribute('aria-expanded', 'false')
      expect(screen.queryByRole('link', { name: 'SSH Hosts' })).not.toBeInTheDocument()
      expect(where()).toBe('/start')
    })
  })

  describe('Proxy group under Network (NET-10)', () => {
    const BLUE = 'rgb(37, 99, 235)'

    function networkButton() {
      return screen.getByRole('button', { name: 'Network' })
    }

    function proxyButton() {
      return screen.getByRole('button', { name: 'Proxy' })
    }

    function proxyGroup() {
      return screen.getByRole('group', { name: 'Proxy' })
    }

    describe('Structure', () => {
      it('lists Proxy with Setup and Blocks after Certificates and before MCP Server', () => {
        renderSettingsNav({ activeSection: 'network-proxy-setup' })

        expect(entries().map((b) => b.textContent)).toEqual([
          'General',
          'Environments',
          'Variables',
          'Network',
          'SSH Hosts',
          'Certificates',
          'Proxy',
          'Setup',
          'Blocks',
          'MCP Server',
          'WAVE Server',
          'Backup',
          'About',
        ])
      })

      it('puts the Proxy parent and its child group inside the Network group', () => {
        renderSettingsNav({ activeSection: 'network-proxy-setup' })

        const network = screen.getByRole('group', { name: 'Network' })
        expect(within(network).getByRole('button', { name: 'Proxy' })).toBe(proxyButton())
        expect(within(network).getByRole('group', { name: 'Proxy' })).toBe(proxyGroup())
      })

      it('stays hidden with its children while the Network group is closed, whatever its own choice', async () => {
        const user = userEvent.setup()
        useSettingsNavStore.setState({ proxyExpanded: true })
        renderSettingsNav({ activeSection: 'environments' })

        expect(screen.queryByRole('button', { name: 'Proxy' })).not.toBeInTheDocument()
        expect(screen.queryByRole('link', { name: 'Setup' })).not.toBeInTheDocument()
        expect(screen.queryByRole('link', { name: 'Blocks' })).not.toBeInTheDocument()

        await user.click(networkButton())

        expect(proxyButton()).toHaveAttribute('aria-expanded', 'true')
        expect(screen.getByRole('link', { name: 'Setup' })).toBeInTheDocument()
      })

      it('is closed while the active section is outside Proxy', () => {
        renderSettingsNav({ activeSection: 'network-ssh-hosts' })

        expect(proxyButton()).toHaveAttribute('aria-expanded', 'false')
        expect(screen.queryByRole('group', { name: 'Proxy' })).not.toBeInTheDocument()
        expect(screen.queryByRole('link', { name: 'Setup' })).not.toBeInTheDocument()
        expect(screen.queryByRole('link', { name: 'Blocks' })).not.toBeInTheDocument()
      })

      it('carries a chevron that points right while closed and down while open', async () => {
        const user = userEvent.setup()
        renderSettingsNav({ activeSection: 'network-ssh-hosts' })

        expect(proxyButton().querySelector('svg.lucide-chevron-right')).toBeInTheDocument()
        expect(proxyButton().querySelector('svg.lucide-chevron-down')).not.toBeInTheDocument()

        await user.click(proxyButton())

        expect(proxyButton().querySelector('svg.lucide-chevron-down')).toBeInTheDocument()
        expect(proxyButton().querySelector('svg.lucide-chevron-right')).not.toBeInTheDocument()
      })
    })

    describe('Opening and closing', () => {
      it('opens on click and shows Setup and Blocks in a group labeled "Proxy"', async () => {
        const user = userEvent.setup()
        renderSettingsNav({ activeSection: 'network-ssh-hosts' })

        await user.click(proxyButton())

        expect(proxyButton()).toHaveAttribute('aria-expanded', 'true')
        const children = within(proxyGroup()).getAllByRole('link')
        expect(children.map((b) => b.textContent)).toEqual(['Setup', 'Blocks'])
      })

      it('points aria-controls at the child group', async () => {
        const user = userEvent.setup()
        renderSettingsNav({ activeSection: 'network-ssh-hosts' })

        await user.click(proxyButton())

        expect(proxyGroup().id).not.toBe('')
        expect(proxyButton()).toHaveAttribute('aria-controls', proxyGroup().id)
      })

      it('closes again on a second click', async () => {
        const user = userEvent.setup()
        renderSettingsNav({ activeSection: 'network-ssh-hosts' })

        await user.click(proxyButton())
        await user.click(proxyButton())

        expect(proxyButton()).toHaveAttribute('aria-expanded', 'false')
        expect(screen.queryByRole('link', { name: 'Setup' })).not.toBeInTheDocument()
        expect(screen.queryByRole('link', { name: 'Blocks' })).not.toBeInTheDocument()
      })

      it('has no page of its own: a click toggles only and never navigates', async () => {
        const user = userEvent.setup()
        renderSettingsNav({
          activeSection: 'network-ssh-hosts',
        })

        await user.click(proxyButton())
        await user.click(proxyButton())

        expect(where()).toBe('/start')
      })

      it('toggles with Enter and Space without navigating', async () => {
        const user = userEvent.setup()
        renderSettingsNav({
          activeSection: 'network-ssh-hosts',
        })

        proxyButton().focus()
        await user.keyboard('{Enter}')
        expect(proxyButton()).toHaveAttribute('aria-expanded', 'true')

        await user.keyboard(' ')
        expect(proxyButton()).toHaveAttribute('aria-expanded', 'false')
        expect(where()).toBe('/start')
      })

      it('puts the open children in Tab order between Proxy and MCP Server', async () => {
        const user = userEvent.setup()
        renderSettingsNav({ activeSection: 'network-ssh-hosts' })

        await user.click(proxyButton())
        proxyButton().focus()

        await user.tab()
        expect(screen.getByRole('link', { name: 'Setup' })).toHaveFocus()
        await user.tab()
        expect(screen.getByRole('link', { name: 'Blocks' })).toHaveFocus()
        await user.tab()
        expect(screen.getByRole('link', { name: /MCP Server/i })).toHaveFocus()
      })

      it('closes on click while a child is active, without navigating', async () => {
        const user = userEvent.setup()
        renderSettingsNav({
          activeSection: 'network-proxy-setup',
        })

        await user.click(proxyButton())

        expect(proxyButton()).toHaveAttribute('aria-expanded', 'false')
        expect(screen.queryByRole('link', { name: 'Setup' })).not.toBeInTheDocument()
        expect(where()).toBe('/start')
      })
    })

    describe('Choosing a child', () => {
      it('Setup is a link to its page network-proxy-setup (REQ-5.2.1.5)', async () => {
        const user = userEvent.setup()
        renderSettingsNav({
          activeSection: 'network-ssh-hosts',
        })

        await user.click(proxyButton())
        await user.click(screen.getByRole('link', { name: 'Setup' }))

        expect(where()).toBe('/at/network-proxy-setup')
      })

      it('Blocks is a link to its page network-proxy-blocks (REQ-5.2.1.5)', async () => {
        const user = userEvent.setup()
        renderSettingsNav({
          activeSection: 'network-ssh-hosts',
        })

        await user.click(proxyButton())
        await user.click(screen.getByRole('link', { name: 'Blocks' }))

        expect(where()).toBe('/at/network-proxy-blocks')
      })
    })

    describe('Active child', () => {
      it('is open, inside an open Network group, with Setup current when Proxy Setup is active', () => {
        renderSettingsNav({ activeSection: 'network-proxy-setup' })

        expect(networkButton()).toHaveAttribute('aria-expanded', 'true')
        expect(proxyButton()).toHaveAttribute('aria-expanded', 'true')
        const setup = screen.getByRole('link', { name: 'Setup' })
        expect(setup).toHaveAttribute('aria-current', 'page')
        expect(setup).toHaveStyle({ backgroundColor: BLUE })
        expect(setup).toHaveStyle({ color: 'rgb(255, 255, 255)' })
        expect(screen.getByRole('link', { name: 'Blocks' })).not.toHaveAttribute('aria-current')
      })

      it('is open, inside an open Network group, with Blocks current when Proxy Blocks is active', () => {
        renderSettingsNav({ activeSection: 'network-proxy-blocks' })

        expect(networkButton()).toHaveAttribute('aria-expanded', 'true')
        expect(proxyButton()).toHaveAttribute('aria-expanded', 'true')
        const blocks = screen.getByRole('link', { name: 'Blocks' })
        expect(blocks).toHaveAttribute('aria-current', 'page')
        expect(blocks).toHaveStyle({ backgroundColor: BLUE })
        expect(blocks).toHaveStyle({ color: 'rgb(255, 255, 255)' })
        expect(screen.getByRole('link', { name: 'Setup' })).not.toHaveAttribute('aria-current')
      })

      it('does not highlight the Proxy or the Network parent while a child is active (SETTINGS-3)', () => {
        renderSettingsNav({ activeSection: 'network-proxy-setup' })

        expect(proxyButton()).not.toHaveAttribute('aria-current')
        expect(proxyButton()).not.toHaveStyle({ backgroundColor: BLUE })
        expect(networkButton()).not.toHaveAttribute('aria-current')
        expect(networkButton()).not.toHaveStyle({ backgroundColor: BLUE })
      })

      it('marks exactly one item active while a child is active', () => {
        renderSettingsNav({ activeSection: 'network-proxy-blocks' })

        const active = entries().filter((b) => b.style.backgroundColor === BLUE)
        expect(active).toHaveLength(1)
        expect(active[0]).toHaveTextContent('Blocks')
        expect(entries().filter((b) => b.hasAttribute('aria-current'))).toEqual(
          active,
        )
      })

      it('opens when the active section moves to a Proxy page', () => {
        const { rerender } = renderSettingsNav({ activeSection: 'network-ssh-hosts' })
        expect(proxyButton()).toHaveAttribute('aria-expanded', 'false')

        rerender(navOn('network-proxy-blocks'))

        expect(proxyButton()).toHaveAttribute('aria-expanded', 'true')
        expect(screen.getByRole('link', { name: 'Blocks' })).toHaveAttribute(
          'aria-current',
          'page',
        )
      })

      it('opens Network and Proxy when the active section moves to a Proxy page from outside Network', () => {
        const { rerender } = renderSettingsNav({ activeSection: 'general-logging' })
        expect(networkButton()).toHaveAttribute('aria-expanded', 'false')

        rerender(navOn('network-proxy-setup'))

        expect(networkButton()).toHaveAttribute('aria-expanded', 'true')
        expect(proxyButton()).toHaveAttribute('aria-expanded', 'true')
        expect(screen.getByRole('link', { name: 'Setup' })).toHaveAttribute(
          'aria-current',
          'page',
        )
      })
    })

    describe('Remembered choice', () => {
      it('stays open after moving from a Proxy page to another Network page', () => {
        const { rerender } = renderSettingsNav({ activeSection: 'network-proxy-setup' })

        rerender(navOn('network-ssh-hosts'))

        expect(proxyButton()).toHaveAttribute('aria-expanded', 'true')
        expect(screen.getByRole('link', { name: 'Setup' })).not.toHaveAttribute('aria-current')
        expect(screen.getByRole('link', { name: 'Blocks' })).toBeInTheDocument()
      })

      it('stays open after moving from a Proxy page to a section outside Network', () => {
        const { rerender } = renderSettingsNav({ activeSection: 'network-proxy-blocks' })

        rerender(navOn('mcp'))

        expect(networkButton()).toHaveAttribute('aria-expanded', 'true')
        expect(proxyButton()).toHaveAttribute('aria-expanded', 'true')
        expect(screen.getByRole('link', { name: 'Setup' })).toBeInTheDocument()
      })

      it('stays open after the user opens it and moves to another section', async () => {
        const user = userEvent.setup()
        const { rerender } = renderSettingsNav({ activeSection: 'network-ssh-hosts' })

        await user.click(proxyButton())
        rerender(navOn('network-certificates'))

        expect(proxyButton()).toHaveAttribute('aria-expanded', 'true')
      })

      it('keeps the user opening it when Settings is left and opened again', async () => {
        const user = userEvent.setup()
        const { unmount } = renderSettingsNav({ activeSection: 'network-ssh-hosts' })

        await user.click(proxyButton())
        unmount()
        renderSettingsNav({ activeSection: 'network-certificates' })

        expect(proxyButton()).toHaveAttribute('aria-expanded', 'true')
      })

      it('keeps the user closing it when Settings is left and opened again on a Proxy page', async () => {
        const user = userEvent.setup()
        const { unmount } = renderSettingsNav({ activeSection: 'network-proxy-setup' })

        await user.click(proxyButton())
        unmount()
        renderSettingsNav({ activeSection: 'network-proxy-setup' })

        expect(proxyButton()).toHaveAttribute('aria-expanded', 'false')
        expect(screen.queryByRole('link', { name: 'Setup' })).not.toBeInTheDocument()
      })

      it('keeps an auto-opened group open when Settings is left from a Proxy page and opened again elsewhere', () => {
        const { unmount } = renderSettingsNav({ activeSection: 'network-proxy-blocks' })

        unmount()
        renderSettingsNav({ activeSection: 'general-logging' })

        expect(networkButton()).toHaveAttribute('aria-expanded', 'true')
        expect(proxyButton()).toHaveAttribute('aria-expanded', 'true')
      })

      it('shows Proxy as it was left after the Network group is closed and opened again', async () => {
        const user = userEvent.setup()
        renderSettingsNav({ activeSection: 'network-proxy-blocks' })

        await user.click(networkButton())
        expect(screen.queryByRole('button', { name: 'Proxy' })).not.toBeInTheDocument()

        await user.click(networkButton())

        expect(proxyButton()).toHaveAttribute('aria-expanded', 'true')
        expect(screen.getByRole('link', { name: 'Blocks' })).toHaveAttribute(
          'aria-current',
          'page',
        )
      })
    })

    describe('Nav store', () => {
      it('holds no choice in the store while the group was neither shown open nor toggled', () => {
        renderSettingsNav({ activeSection: 'network-ssh-hosts' })

        expect(proxyButton()).toHaveAttribute('aria-expanded', 'false')
        expect(useSettingsNavStore.getState().proxyExpanded).toBeNull()
      })

      it('records the group open in the store when a Proxy page is shown', () => {
        renderSettingsNav({ activeSection: 'network-proxy-setup' })

        expect(useSettingsNavStore.getState().proxyExpanded).toBe(true)
      })

      it('records the user opening and closing it in the store', async () => {
        const user = userEvent.setup()
        renderSettingsNav({ activeSection: 'network-ssh-hosts' })

        await user.click(proxyButton())
        expect(useSettingsNavStore.getState().proxyExpanded).toBe(true)

        await user.click(proxyButton())
        expect(useSettingsNavStore.getState().proxyExpanded).toBe(false)
      })

      it('leaves the Network choice in the store alone when Proxy is toggled', async () => {
        const user = userEvent.setup()
        renderSettingsNav({ activeSection: 'network-ssh-hosts' })

        await user.click(proxyButton())
        await user.click(proxyButton())

        expect(useSettingsNavStore.getState().networkExpanded).toBe(true)
        expect(networkButton()).toHaveAttribute('aria-expanded', 'true')
      })

      it('follows a closed choice already in the store, even on a Proxy page', () => {
        useSettingsNavStore.setState({ proxyExpanded: false })

        renderSettingsNav({ activeSection: 'network-proxy-setup' })

        expect(proxyButton()).toHaveAttribute('aria-expanded', 'false')
        expect(useSettingsNavStore.getState().proxyExpanded).toBe(false)
      })

      it('follows an open choice already in the store on a page outside Proxy', () => {
        useSettingsNavStore.setState({ proxyExpanded: true })

        renderSettingsNav({ activeSection: 'network-certificates' })

        expect(proxyButton()).toHaveAttribute('aria-expanded', 'true')
        expect(within(proxyGroup()).getAllByRole('link')).toHaveLength(2)
      })
    })
  })

  describe('isNetworkSection', () => {
    const PROXY_SECTIONS: SettingsSection[] = ['network-proxy-setup', 'network-proxy-blocks']
    const OTHER_NETWORK_SECTIONS: SettingsSection[] = ['network-ssh-hosts', 'network-certificates']
    const SECTIONS_OUTSIDE_NETWORK: SettingsSection[] = [
      'general-logging',
      'general-workbench',
      'general-time-zone',
      'general-secret-masking',
      'environments',
      'variables',
      'mcp',
      'server',
      'backup',
      'about',
    ]

    it.each(PROXY_SECTIONS)('is true for %s', (section) => {
      expect(isNetworkSection(section)).toBe(true)
    })

    it.each(OTHER_NETWORK_SECTIONS)('stays true for %s', (section) => {
      expect(isNetworkSection(section)).toBe(true)
    })

    it.each(SECTIONS_OUTSIDE_NETWORK)('stays false for %s', (section) => {
      expect(isNetworkSection(section)).toBe(false)
    })
  })

  describe('Custom ClassName', () => {
    it('accepts additional className', () => {
      const { container } = renderSettingsNav({ className: 'custom-nav' })
      expect(container.querySelector('.custom-nav')).toBeInTheDocument()
    })
  })
})
