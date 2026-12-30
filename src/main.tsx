import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import Widget from './Widget'
import './index.css'

// Set by the backend before the page loads, in widget windows only.
const widget = (window as { __CTRL_WIDGET__?: string }).__CTRL_WIDGET__

createRoot(document.getElementById('root')!).render(<StrictMode>{widget ? <Widget kind={widget} /> : <App />}</StrictMode>)
