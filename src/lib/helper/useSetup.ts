import { useEffect, useSyncExternalStore } from 'react'
import { checkHelper } from './link'
import { loadSetup, lookAgain, onSetupState, setupState, type SetupState } from './setup'
import { useHelper } from './useHelper'

/** What is ready on the machine, asked again when the connection comes back and when the person returns to the tab. */
export function useSetup(on: boolean): SetupState {
  const { link, epoch } = useHelper()
  useEffect(() => {
    if (!on) return
    if (link === 'unknown') void checkHelper()
    else if (link === 'ready') void loadSetup()
  }, [on, link, epoch])
  useEffect(() => {
    if (!on) return
    const back = () => { if (document.visibilityState === 'visible') lookAgain() }
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', back)
    return () => { window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back) }
  }, [on])
  return useSyncExternalStore(onSetupState, setupState)
}
