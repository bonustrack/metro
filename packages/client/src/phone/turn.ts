export class StepError extends Error {}
export class Moved extends Error {}

export class Turn {
  private why: StepError | null = null;
  private halt: (why: StepError) => void = () => undefined;
  private readonly stopped = new Promise<never>((_resolve, reject) => { this.halt = reject; });

  constructor() {
    this.stopped.catch(() => undefined);
  }

  stop(why: StepError): void {
    this.why ??= why;
    this.halt(this.why);
  }

  check(): void {
    if (this.why !== null) throw this.why;
  }

  async until<T>(work: () => Promise<T>): Promise<T> {
    this.check();
    const result = await Promise.race([work(), this.stopped]);
    this.check();
    return result;
  }
}
