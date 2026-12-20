import React from 'react'
import { OwnerProvider } from './context/OwnerContext'
import { PreferencesProvider } from './context/PreferencesContext'
import AppRoutes from './routes/AppRoutes'
import AppPreferences from './components/AppPreferences'
import { NativeBackHandler } from './components/BackButton'

export default function App() {
  return (
    <PreferencesProvider>
      <OwnerProvider>
        <AppRoutes />
      </OwnerProvider>
      <AppPreferences />
      {/* The Android app's back button goes to the previous page (BackButton.jsx). */}
      <NativeBackHandler />
    </PreferencesProvider>
  )
}
