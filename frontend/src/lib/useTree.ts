"use client"

import { useEffect, useState } from "react"
import { indexTree, loadSnapshot, type TreeIndex } from "./tree"
import { loadGraph } from "./graph"
import type { GraphData } from "./types"

export function useTree(): { tree: TreeIndex | null; error: string | null; reload: () => void } {
  const [tree, setTree] = useState<TreeIndex | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    let live = true
    loadSnapshot(nonce > 0)
      .then((snap) => { if (live) { setTree(indexTree(snap)); setError(null) } })
      .catch((err: Error) => { if (live) setError(err.message) })
    return () => { live = false }
  }, [nonce])

  return { tree, error, reload: () => setNonce((n) => n + 1) }
}

/** The research graph's people and links. Pages work without it; graph is null until it answers. */
export function useGraph(): { graph: GraphData | null; graphError: string | null } {
  const [graph, setGraph] = useState<GraphData | null>(null)
  const [graphError, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    loadGraph()
      .then((g) => { if (live) setGraph(g) })
      .catch((err: Error) => { if (live) setError(err.message) })
    return () => { live = false }
  }, [])
  return { graph, graphError }
}
