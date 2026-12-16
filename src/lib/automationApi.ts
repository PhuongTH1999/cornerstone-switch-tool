// Automation API (be-platform project `automation`, mounted at /api/automation), with the hub session.
import API_BASE_URL from '../config/api'
import { createAutomationApi } from './automation/client'
import { readToken } from './hubApi'

export * from './automation/client'

/** Absolute, because the CLI needs it too. */
export const automationBase = () => {
  const root = API_BASE_URL.startsWith('http') ? API_BASE_URL : `${window.location.origin}${API_BASE_URL}`
  return `${root}/automation`
}

export const automationApi = createAutomationApi(automationBase, readToken)
