import React from 'react';

/**
 * Catches an error thrown while a page is drawn. Without it React takes the
 * whole app down and the window stays blank. The editor's save tracker keeps
 * unsaved text when the editor is taken down, so nothing typed is lost.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error, info) {
    console.error('[TexOwl] A page could not be shown:', error, info?.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-surface p-6">
        <div className="max-w-md text-center space-y-4">
          <h1 className="text-lg font-semibold text-ink">This page could not be shown</h1>
          <p className="text-sm text-muted">
            Something went wrong while TexOwl was drawing this page. Your files are safe.
            Reload the page, or go back to your projects.
          </p>
          <div className="flex items-center justify-center gap-3">
            <button
              onClick={() => window.location.reload()}
              className="px-5 py-2 text-sm font-bold bg-accent text-accent-ink rounded-lg hover:bg-accent-hi transition-colors"
            >
              Reload
            </button>
            <a
              href="/app/dashboard"
              className="px-5 py-2 text-sm font-semibold text-muted rounded-lg hover:bg-sel hover:text-ink transition-colors"
            >
              Back to projects
            </a>
          </div>
        </div>
      </div>
    );
  }
}
