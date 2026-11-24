class VietNoteCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.pcm = new Float32Array(1600);
    this.length = 0;
    this.phase = 0;
    this.sum = 0;
    this.count = 0;
    this.port.onmessage = ({ data, ports }) => {
      if (data === "connect") this.output = ports[0];
      if (data === "finish" && this.output) {
        this.sendSamples();
        this.output.postMessage({ type: "finish" });
        this.output.close();
        this.output = undefined;
      }
    };
  }

  sendSamples() {
    if (!this.length) return;
    const samples = this.pcm.slice(0, this.length);
    this.output.postMessage({ type: "audio", samples }, [samples.buffer]);
    this.length = 0;
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input || !this.output) return true;
    for (const sample of input) {
      this.sum += sample;
      this.count += 1;
      this.phase += 16000;
      if (this.phase >= sampleRate) {
        this.pcm[this.length++] = this.sum / this.count;
        this.phase -= sampleRate;
        this.sum = 0;
        this.count = 0;
        if (this.length === this.pcm.length) this.sendSamples();
      }
    }
    return true;
  }
}

registerProcessor("vietnote-capture", VietNoteCapture);
