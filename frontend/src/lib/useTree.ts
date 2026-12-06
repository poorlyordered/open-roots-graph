"use client"

import { useEffect, useState } from "react"
import { indexTree, loadSnapshot, type TreeIndex } from "./tree"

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
