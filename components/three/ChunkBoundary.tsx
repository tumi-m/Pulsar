"use client";

import { Component, type ReactNode } from "react";

/**
 * Round a part of the scene it can do without: the finish, the physics. If its
 * chunk doesn't arrive (a flaky connection, a deploy mid-visit) the scene goes
 * on without it, rather than the error taking the whole canvas down.
 */
export class ChunkBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.warn("[crate] going on without a part of the scene:", error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}
