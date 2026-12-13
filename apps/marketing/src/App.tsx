import './App.css'
import { isDevEnv, KatalystProvider } from '@swcstudio/react'
import { RouterProvider } from '@tanstack/react-router'
import { router } from './router'

const App = () => {
  return (
    <KatalystProvider devtools={isDevEnv}>
      <RouterProvider router={router} />
    </KatalystProvider>
  )
}

export default App
