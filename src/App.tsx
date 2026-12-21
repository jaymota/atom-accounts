import { useState, type ReactNode } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './lib/auth'
import { BusinessProvider, useBusiness } from './lib/business'
import { homeFor, mayOpen } from './lib/access'
import Activity from './pages/Activity'
import ChooseBusiness from './pages/ChooseBusiness'
import ChoosePin from './pages/ChoosePin'
import Claims from './pages/Claims'
import EmailPage from './pages/EmailPage'
import Home from './pages/Home'
import Inbox from './pages/Inbox'
import Layout from './pages/Layout'
import Login from './pages/Login'
import Logins from './pages/Logins'
import Problems from './pages/Problems'
import ToPay from './pages/ToPay'
import Bank from './pages/Bank'
import Upload from './pages/Upload'

/** A page this login may not open sends it to its own start page. */
function Only({ path, children }: { path: string; children: ReactNode }) {
  const { me } = useAuth()
  return mayOpen(path, me?.role) ? <>{children}</> : <Navigate to={homeFor(me?.role)} replace />
}

function Gate() {
  const { loading, session, me } = useAuth()
  const { business } = useBusiness()
  // The first PIN typed at login, kept in memory only, so it isn't typed twice.
  const [firstPin, setFirstPin] = useState('')

  if (loading) return <div className="p-8 text-center text-stone-500">Loading…</div>
  if (!session || !me) return <Login onFirstPin={setFirstPin} />
  if (me.must_change_pin) return <ChoosePin first firstPin={firstPin || undefined} />
  // The Team login never chooses a business: it only sends expense claims.
  if (!business && me.role !== 'team') return <ChooseBusiness />

  return (
    <HashRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Only path="/"><Home /></Only>} />
          <Route path="problems" element={<Only path="/problems"><Problems /></Only>} />
          <Route path="to-pay" element={<Only path="/to-pay"><ToPay /></Only>} />
          <Route path="bank" element={<Only path="/bank"><Bank /></Only>} />
          <Route path="upload" element={<Only path="/upload"><Upload /></Only>} />
          <Route path="inbox" element={<Only path="/inbox"><Inbox /></Only>} />
          <Route path="email/:id" element={<Only path="/email/:id"><EmailPage /></Only>} />
          <Route path="claims" element={<Only path="/claims"><Claims /></Only>} />
          <Route path="logins" element={<Only path="/logins"><Logins /></Only>} />
          <Route path="activity" element={<Only path="/activity"><Activity /></Only>} />
          <Route path="my-pin" element={<Only path="/my-pin"><ChoosePin first={false} /></Only>} />
          <Route path="*" element={<Navigate to={homeFor(me.role)} replace />} />
        </Route>
      </Routes>
    </HashRouter>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <BusinessProvider>
        <Gate />
      </BusinessProvider>
    </AuthProvider>
  )
}
