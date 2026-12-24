/** ARTIF-17: what happens to the files of the open canvas. */

import { expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { FileLossRows } from '@/components/shared/file-loss-rows'

it.each([
  [3, '3 files will be permanently deleted'],
  [1, '1 file will be permanently deleted'],
  [1234, '1,234 files will be permanently deleted'],
])('counts %i under artifact:// and keeps testdata://', (count, text) => {
  render(<FileLossRows count={count} />)
  expect(screen.getByText('artifact://')).toBeInTheDocument()
  expect(screen.getByText(text)).toBeInTheDocument()
  expect(screen.getByText('testdata://')).toBeInTheDocument()
  expect(screen.getByText('Remains intact')).toBeInTheDocument()
})

it('shows nothing without files', () => {
  const { container } = render(<FileLossRows count={0} />)
  expect(container).toBeEmptyDOMElement()
})
