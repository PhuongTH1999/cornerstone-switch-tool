import { useCallback } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import type { FilterValues } from './parts'

/** Filters live in the URL, so a filtered page can be shared. Changing one keeps the "opened from" state. */
export function useRunFilters() {
  const [params, setParams] = useSearchParams()
  const { state } = useLocation()
  const set = useCallback((patch: Record<string, string | undefined>) => {
    setParams(current => {
      const next = new URLSearchParams(current)
      for (const [key, value] of Object.entries(patch)) if (value) next.set(key, value); else next.delete(key)
      return next
    }, { replace: true, state })
  }, [setParams, state])
  const values: FilterValues = { pkg: params.get('pkg') ?? '', plat: params.get('plat') ?? '', case: params.get('case') ?? '' }
  const shared = new URLSearchParams(Object.entries(values).filter(([, value]) => value)).toString()
  return { values, set, params, search: shared ? `?${shared}` : '', state }
}
