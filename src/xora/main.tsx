import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import Xora from './Xora'
import '../index.css'

createRoot(document.getElementById('root')!).render(<StrictMode><Xora /></StrictMode>)
