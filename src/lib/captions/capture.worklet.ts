/**
 * Runs on the browser's audio thread: hands the call's incoming sound, mixed to one channel, to the
 * captions worker in small pieces through the port it is given, without passing through the page.
 */

declare const registerProcessor: (name: string, processor: new () => CaptionTap) => void;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}

const CHUNK = 2048;

class CaptionTap extends AudioWorkletProcessor {
  private out?: MessagePort;
  private buffer = new Float32Array(CHUNK);
  private filled = 0;

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<MessagePort>) => {
      this.out = event.data;
    };
  }

  process(inputs: Float32Array[][]) {
    const channels = inputs[0];
    if (!this.out || !channels?.length) return true;
    const frames = channels[0].length;
    for (let i = 0; i < frames; i++) {
      let sum = 0;
      for (const channel of channels) sum += channel[i];
      this.buffer[this.filled++] = sum / channels.length;
      if (this.filled === CHUNK) {
        this.out.postMessage(this.buffer, [this.buffer.buffer]);
        this.buffer = new Float32Array(CHUNK);
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor('caption-tap', CaptionTap);
