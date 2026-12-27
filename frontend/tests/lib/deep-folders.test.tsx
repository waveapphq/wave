/** REQ-3.4.3.2: every walk over a folder tree passes a very deep one. */

import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ArtifactMeta } from '@/features/artifacts/api/types'
import { ArtifactTree } from '@/features/artifacts/detail/artifact-tree'
import { buildArtifactTree, nodeCounts, subtreeSize, type ArtifactTreeNode } from '@/features/artifacts/lib/artifact-sections'
import type { TestDataEntry } from '@/features/tests/api/types'
import { buildTree, type TestDataNode } from '@/features/workbench/common/testdata/testdata-entries'
import { subtreeSize as pathSubtreeSize, type PathTreeNode } from '@/lib/path-tree'
import { nest, unwrap } from '../utils/deep-trees'

// Every folder's path holds the names above it, so a path gets fewer levels.
const PATH_LEVELS = 8_000
const DEEP_PATH = Array.from({ length: PATH_LEVELS }, () => 'd').join('/')

const artifact = { id: 'a-1', name: 'deep.log', path: 'logs/deep.log', size_bytes: 7 } as ArtifactMeta
const file: ArtifactTreeNode = { name: 'deep.log', path: 'logs/deep.log', children: [], artifact }
const folder = () =>
  nest<ArtifactTreeNode>(file, (inner, level) => ({
    name: `d-${level}`,
    path: `d-${level}`,
    children: [inner],
    artifact: null,
  }))

describe('nested folders', () => {
  it('adds up the size of the innermost file', () => {
    expect(subtreeSize(folder())).toBe(7)
    const tree = nest<PathTreeNode<{ size_bytes: number }>>(
      { name: 'f', path: 'f', children: [], item: { size_bytes: 7 } } as never,
      (inner, level) => ({ name: `d-${level}`, path: `d-${level}`, children: [inner], item: null }) as never,
    )
    expect(pathSubtreeSize(tree as never)).toBe(7)
  })

  it('counts the innermost failed Test', () => {
    expect(nodeCounts(folder(), new Set(['deep'])).failed).toBe(1)
  })

  it('lists the innermost file in the flat view', () => {
    const nodes = [folder()]
    const flat = <ArtifactTree mode="flat" showRemoved={false} nodes={nodes} onDownload={vi.fn()} onDelete={vi.fn()} />
    expect(() => render(flat)).not.toThrow()
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByText('logs/deep.log')).toBeInTheDocument()
  })

  it('builds the artifact tree of a deep path', () => {
    const tree = () => buildArtifactTree([{ ...artifact, path: DEEP_PATH }])
    expect(tree).not.toThrow()
    const last = unwrap(tree()[0], (node: ArtifactTreeNode) => node.children[0], PATH_LEVELS - 1) as ArtifactTreeNode
    expect(last.artifact?.id).toBe('a-1')
  })

  it('builds the Test Data tree of a deep path', () => {
    const entry = { path: DEEP_PATH, kind: 'file', size_bytes: 7 } as TestDataEntry
    const build = () => buildTree([entry])
    expect(build).not.toThrow()
    const tree = build()
    expect(tree[0].sizeBytes).toBe(7)
    const last = unwrap(tree[0], (node: TestDataNode) => node.children[0], PATH_LEVELS - 1) as TestDataNode
    expect(last.kind).toBe('file')
  })
})
