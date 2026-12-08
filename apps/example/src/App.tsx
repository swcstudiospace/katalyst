import './App.css'
import { KatalystProvider } from '@swcstudio/react'
import { RouterProvider } from '@tanstack/react-router'
import { router } from './router'

const App = () => {
  return (
    <KatalystProvider devtools>
      <RouterProvider router={router} />
    </KatalystProvider>
  )
}

export default App
