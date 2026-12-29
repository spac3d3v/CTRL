import { createContext, useContext } from 'react'
import type { Config } from './types'

export interface Store {
  config: Config
  /** Persists through the backend, which validates it. */
  update: (patch: Partial<Config>) => Promise<boolean>
  setConfig: (config: Config) => void
  /** Runs an action and reports the real outcome. */
  run: (action: () => Promise<unknown>, success?: string) => Promise<boolean>
  confirm: (title: string, body: string, action: string) => Promise<boolean>
}

export const StoreContext = createContext<Store | null>(null)
export function useStore(): Store {
  const store = useContext(StoreContext)
  if (!store) throw new Error('Store missing')
  return store
}
