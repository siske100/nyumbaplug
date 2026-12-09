import { Component, type ErrorInfo, type ReactNode } from "react";

interface State { failed: boolean }

/** One broken screen should not blank the whole app. Changing `resetKey` (the route) clears the error. */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, State> {
  state: State = { failed: false };
  componentDidUpdate(previous: { resetKey?: string }) { if (this.state.failed && previous.resetKey !== this.props.resetKey) this.setState({ failed: false }); }
  static getDerivedStateFromError(): State { return { failed: true }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error("Screen failed to render:", error, info.componentStack); }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="grid min-h-dvh place-items-center px-6 py-12 text-center">
        <div className="max-w-sm">
          <h1 className="text-2xl font-bold">This page could not load</h1>
          <p className="mt-2 text-sm text-graphite-300">Nothing you entered was lost or sent. Reload the page to try again. If it keeps happening, tell us what you were doing.</p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button type="button" onClick={() => location.reload()} className="rounded-full bg-ember-500 px-5 py-2.5 text-sm font-semibold text-white">Reload</button>
            <a href="/" className="rounded-full border border-graphite-600 px-5 py-2.5 text-sm font-semibold">Go to home</a>
          </div>
        </div>
      </main>
    );
  }
}
