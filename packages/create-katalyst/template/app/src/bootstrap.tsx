import './fonts.css'
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'

const container = document.getElementById('emp-root')
if (!container) {
  throw new Error('missing #emp-root mount node in index.html')
}
const root = ReactDOM.createRoot(container)
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
