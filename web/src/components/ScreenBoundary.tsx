import { Component, type ReactNode } from "react";

export default class ScreenBoundary extends Component<{ name: string; children: ReactNode }, { failed: string | null }> {
  state = { failed: null as string | null };

  static getDerivedStateFromError() {
    return { failed: "" };
  }

  componentDidCatch() {
    this.setState({ failed: this.props.name });
  }

  componentDidUpdate() {
    if (this.state.failed && this.state.failed !== this.props.name) this.setState({ failed: null });
  }

  render() {
    if (this.state.failed === null) return this.props.children;
    return (
      <div className="placeholder-section">
        <h1>This view didn't load</h1>
        <p>The rest of the dashboard still works. Pick another page, or refresh to try this one again.</p>
        <p><button type="button" className="btn primary" onClick={() => window.location.reload()}>Refresh</button></p>
      </div>
    );
  }
}
