import { appendFile } from 'fs';
import { Logger } from 'homebridge';

export class HomeTelemetry {
  private failed = false;

  constructor(private readonly file: string, private readonly log: Logger) {}

  record(source: string, kind: string, device: string, payload: object): void {
    const record = JSON.stringify({ version: 1, at: new Date().toISOString(), source, kind, device, payload });
    appendFile(this.file, record + '\n', { mode: 0o600 }, error => {
      if (error && !this.failed) {
        this.log.warn('Could not record home telemetry:', error.message);
      }
      this.failed = Boolean(error);
    });
  }
}
