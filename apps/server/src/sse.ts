type SseListener = (event: string, data: unknown) => void;

const listeners = new Set<SseListener>();

export function subscribeSse(listener: SseListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function broadcastSse(event: string, data: unknown): void {
  for (const listener of listeners) {
    try {
      listener(event, data);
    } catch {
      listeners.delete(listener);
    }
  }
}

export function sseClientCount(): number {
  return listeners.size;
}
