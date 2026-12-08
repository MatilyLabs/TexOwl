import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import ProjectDashboard from './components/Projects/ProjectDashboard.jsx';
import MainLayout from './components/Layout/MainLayout.jsx';
import { DialogProvider } from './components/Common/DialogProvider.jsx';
import ErrorBoundary from './components/Common/ErrorBoundary.jsx';
import OpenedFilesListener from './components/Projects/OpenedFilesListener.jsx';

// Editor pulls in CodeMirror + PDF.js — load it only when a project opens
const AppShell = lazy(() => import('./components/Layout/AppShell.jsx'));
const EditorView = lazy(() => import('./components/Layout/EditorView.jsx'));
const TexSetupPage = lazy(() => import('./components/Setup/TexSetupPage.jsx'));
const SyncPage = lazy(() => import('./components/Sync/SyncPage.jsx'));
const AboutPage = lazy(() => import('./components/About/AboutPage.jsx'));
const OpenFilePage = lazy(() => import('./components/Projects/OpenFilePage.jsx'));
const DashboardPage = lazy(() => import('./components/Dashboard/DashboardPage.jsx'));

const EditorFallback = () => (
  <div className="h-screen w-screen flex items-center justify-center bg-surface text-muted">
    <span className="font-medium animate-pulse">Opening editor…</span>
  </div>
);

function App() {
  return (
    <ErrorBoundary>
    <DialogProvider>
      <BrowserRouter>
        <OpenedFilesListener />
        <Routes>
        {/* Every page outside the editor shares the sidebar frame */}
        <Route path="/app" element={<MainLayout />}>
          <Route index element={<Navigate to="dashboard" replace />} />
          <Route path="dashboard" element={<DashboardPage />} />
          <Route path="projects" element={<ProjectDashboard mode="all" />} />
          <Route path="sync" element={<SyncPage />} />
          <Route path="setup" element={<TexSetupPage />} />
          <Route path="about" element={<AboutPage />} />
          <Route path="open" element={<OpenFilePage />} />
        </Route>
        <Route
          path="/app/editor/:id"
          element={
            <Suspense fallback={<EditorFallback />}>
              <AppShell>
                <EditorView />
              </AppShell>
            </Suspense>
          }
        />
        {/* Local-first app: no landing/login — straight to the dashboard */}
        <Route path="*" element={<Navigate to="/app/dashboard" replace />} />
        </Routes>
      </BrowserRouter>
    </DialogProvider>
    </ErrorBoundary>
  );
}

export default App;
