export const MAX_ACTIVE_WEBGL = 4;

/** Tracks which panes hold a WebGL context, least recently used first. */
export class WebglLruPool {
  private readonly order = new Set<string>();
  private readonly capacity: number;

  constructor(capacity = MAX_ACTIVE_WEBGL) {
    this.capacity = capacity;
  }

  /** Makes a pane the most recently used one and returns the panes evicted for it. */
  touch(paneId: string): string[] {
    this.order.delete(paneId);
    this.order.add(paneId);
    const evicted = [...this.order].slice(0, Math.max(0, this.order.size - this.capacity));
    evicted.forEach((id) => this.order.delete(id));
    return evicted;
  }

  remove(paneId: string): void {
    this.order.delete(paneId);
  }

  activeIds(): string[] {
    return [...this.order];
  }
}
