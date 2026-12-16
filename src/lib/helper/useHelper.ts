import { useSyncExternalStore } from 'react'
import { helperState, onHelperState, type HelperState } from './link'

export const useHelper = (): HelperState => useSyncExternalStore(onHelperState, helperState)
