import { api } from '../lib/api'
import type { App } from '../lib/types'
import { Thumb } from './Thumb'

export const AppIcon = ({ app }: { app: App }) => (
  <Thumb id={`app:${app.id}`} load={() => api.appIcon(app.id)} className="size-7 rounded-md"
    fallback={<span className="grid size-full place-items-center rounded-md bg-strong font-semibold text-white">{app.name[0]}</span>} />
)
