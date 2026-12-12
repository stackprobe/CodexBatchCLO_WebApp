class JournalRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.remaining = sampleRate * 300;
    this.buffer = new Int16Array(4096);
    this.used = 0;
    this.finished = false;
    this.port.onmessage = () => this.finish();
  }

  flush() {
    if (!this.used) return;
    this.port.postMessage({ buffer: this.buffer.buffer, length: this.used }, [this.buffer.buffer]);
    this.buffer = new Int16Array(4096);
    this.used = 0;
  }

  finish() {
    if (this.finished) return;
    this.finished = true;
    this.flush();
    this.port.postMessage({ finished: true });
  }

  process(inputs) {
    if (this.finished) return false;
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    const length = Math.min(channel.length, this.remaining);
    for (let index = 0; index < length; index++) {
      const sample = Math.max(-1, Math.min(1, channel[index]));
      this.buffer[this.used++] = sample < 0 ? sample * 32768 : sample * 32767;
      if (this.used === this.buffer.length) this.flush();
    }
    this.remaining -= length;
    if (!this.remaining) this.finish();
    return !this.finished;
  }
}

registerProcessor("journal-recorder", JournalRecorder);
