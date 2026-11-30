// The Java gateway uses Resilience4j's count-based defaults for each breaker.
const windowSize = 100;
const probeCount = 10;
const waitToProbe = 60_000;

export class Circuit {
  private state: 'closed' | 'open' | 'probing' = 'closed';
  private outcomes: boolean[] = [];
  private nextProbe = 0;
  private issuedProbes = 0;
  private generation = 0;

  async run<T>(operation: () => Promise<T>, failed: (result: T) => boolean): Promise<T> {
    if (this.state === 'open' && Date.now() >= this.nextProbe) {
      this.transition('probing');
    }
    if (this.state === 'open' || (this.state === 'probing' && this.issuedProbes >= probeCount)) {
      throw new Error('Circuit open');
    }
    if (this.state === 'probing') this.issuedProbes++;
    const generation = this.generation;
    try {
      const result = await operation();
      this.record(generation, failed(result));
      return result;
    } catch (error) {
      this.record(generation, true);
      throw error;
    }
  }

  private record(generation: number, failure: boolean) {
    if (generation !== this.generation) return;
    this.outcomes.push(failure);
    if (this.outcomes.length > windowSize) this.outcomes.shift();
    const required = this.state === 'probing' ? probeCount : windowSize;
    if (this.outcomes.length < required) return;
    if (this.outcomes.filter(Boolean).length * 2 >= required) {
      this.nextProbe = Date.now() + waitToProbe;
      this.transition('open');
    } else if (this.state === 'probing') {
      this.transition('closed');
    }
  }

  private transition(state: 'open' | 'closed' | 'probing') {
    this.state = state;
    this.generation++;
    this.issuedProbes = 0;
    this.outcomes = [];
  }
}
