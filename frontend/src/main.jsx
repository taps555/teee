import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { AccessProvider } from './contexts/AccessContext'
import ErrorBoundary from './components/ErrorBoundary'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <AccessProvider>
        <App />
      </AccessProvider>
    </ErrorBoundary>
  </StrictMode>
)
