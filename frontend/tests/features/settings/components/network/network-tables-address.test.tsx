/** Search, page and page size of the Network tables in the address (REQ-5.2.1.50). */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ColumnDef } from '@tanstack/react-table'
import type { CertificateRow } from '@/features/settings/api/certificates'
import { AdditionalCertificatesTable } from '@/features/settings/components/network/additional-certificates-table'
import { BuiltInAuthoritiesTable } from '@/features/settings/components/network/built-in-authorities-table'
import { NetworkTable } from '@/features/settings/components/network/network-table'
import { address, query, renderAt, step } from '../../../../utils/address-router'
import { pickPageSize } from '../../../../utils/table-layout'

interface Server {
  id: string
  name: string
}

const COLUMNS: ColumnDef<Server, unknown>[] = [{ id: 'name', accessorKey: 'name', header: 'Name' }]
const SERVERS: Server[] = Array.from({ length: 25 }, (_, i) => {
  const name = `host-${String(i + 1).padStart(2, '0')}`
  return { id: name, name }
})

const certificates = (prefix: string): CertificateRow[] =>
  Array.from({ length: 25 }, (_, i) => ({
    id: `${prefix}-${i}`,
    name: `${prefix} CA ${String(i + 1).padStart(2, '0')}`,
    organization: prefix,
    type: 'Root',
    expires: '2031-03-01',
  }))

function openServers(entry: string) {
  return renderAt(
    <NetworkTable
      columns={COLUMNS}
      data={SERVERS}
      getRowId={(row) => row.id}
      getRowLabel={(row) => row.name}
      searchPlaceholder="Search servers…"
      searchText={(row) => row.name}
      entityName="servers"
      emptyMessage="No servers yet"
      data-testid="server-table"
    />,
    '/settings/network/ssh-hosts',
    [entry],
  )
}

function openCertificates(entry: string) {
  return renderAt(
    <>
      <BuiltInAuthoritiesTable certificates={certificates('Public')} loading={false} onView={vi.fn()} />
      <AdditionalCertificatesTable
        certificates={certificates('Corp')}
        loading={false}
        onAdd={vi.fn()}
        onView={vi.fn()}
        onRemove={vi.fn()}
      />
    </>,
    '/settings/network/certificates',
    [entry],
  )
}

const firstNames = (table: HTMLElement) =>
  within(table).getAllByRole('row').slice(1).map((row) => within(row).getAllByRole('cell')[0].textContent)

beforeEach(() => {
  sessionStorage.clear()
})

describe('NetworkTable in the address', () => {
  const PAGE = '/settings/network/ssh-hosts'
  const servers = () => firstNames(screen.getByTestId('server-table'))

  it('opens at the search, page and size of the address', () => {
    openServers(`${PAGE}?search=host-&page=2&pageSize=25`)
    expect(screen.getByRole('searchbox')).toHaveValue('host-')
    openServers(`${PAGE}?page=3`)

    expect(firstNames(screen.getAllByTestId('server-table')[1])).toEqual(SERVERS.slice(20).map(({ name }) => name))
  })

  it('a page is one step, and Back and Forward show it', async () => {
    const user = userEvent.setup()
    const { router } = openServers(PAGE)
    expect(servers()[0]).toBe('host-01')
    await user.click(screen.getByRole('button', { name: 'Next page' }))
    expect(servers()[0]).toBe('host-11')
    expect(query(router).get('page')).toBe('2')

    await step(router, -1)
    expect(servers()[0]).toBe('host-01')
    await step(router, 1)
    expect(servers()[0]).toBe('host-11')
  })

  it('a finished search is one step, goes to the first page and keeps what else the address holds', async () => {
    const user = userEvent.setup()
    const { router } = openServers(`${PAGE}?session=s-9&page=2`)
    expect(screen.getByRole('searchbox')).toBeInTheDocument()
    await user.type(screen.getByRole('searchbox'), 'host-2')
    await waitFor(() => expect(query(router).get('search')).toBe('host-2'))
    expect(query(router).get('session')).toBe('s-9')
    await waitFor(() => expect(servers()).toEqual(['host-20', 'host-21', 'host-22', 'host-23', 'host-24', 'host-25']))

    await step(router, -1)
    expect(address(router)).toBe(`${PAGE}?session=s-9&page=2`)
    expect(screen.getByRole('searchbox')).toHaveValue('')
    expect(servers()[0]).toBe('host-11')
  })

  it('Back after a page size change shows the size before', async () => {
    const { router } = openServers(PAGE)
    expect(servers()).toHaveLength(10)
    await pickPageSize(25)
    await waitFor(() => expect(query(router).get('pageSize')).toBe('25'))
    expect(servers()).toHaveLength(25)

    await step(router, -1)

    expect(servers()).toHaveLength(10)
  })

})

describe('the two Certificates tables in one address', () => {
  const PAGE = '/settings/network/certificates'
  const publicTable = () => screen.getByTestId('built-in-authorities-table')
  const corpTable = () => screen.getByTestId('additional-certificates-table')

  it('each opens at its own search and page', () => {
    openCertificates(`${PAGE}?builtin-search=CA+0&additional-page=2`)
    expect(publicTable()).toBeInTheDocument()

    expect(within(publicTable()).getByRole('searchbox')).toHaveValue('CA 0')
    expect(firstNames(publicTable())).toHaveLength(9)
    expect(within(corpTable()).getByRole('searchbox')).toHaveValue('')
    expect(firstNames(corpTable())[0]).toContain('Corp CA 11')
  })

  it('a change of one leaves the other alone', async () => {
    const user = userEvent.setup()
    const { router } = openCertificates(PAGE)
    await user.click(within(corpTable()).getByRole('button', { name: 'Next page' }))
    expect(firstNames(corpTable())[0]).toContain('Corp CA 11')
    expect(query(router).get('additional-page')).toBe('2')
    await user.type(within(publicTable()).getByRole('searchbox'), 'CA 25')
    await waitFor(() => expect(query(router).get('builtin-search')).toBe('CA 25'))

    expect(query(router).get('additional-page')).toBe('2')
    expect(query(router).get('search')).toBeNull()
    expect(firstNames(corpTable())[0]).toContain('Corp CA 11')
    await waitFor(() => expect(firstNames(publicTable())).toHaveLength(1))
  })
})
