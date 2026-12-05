let recognizer;
let stream;
let segments = [];
let previousText = "";

function decode() {
  while (recognizer.isReady(stream)) recognizer.decode(stream);
  return recognizer.getResult(stream).text.trim();
}

function closeStream() {
  stream?.free();
  stream = undefined;
}

function receiveAudio({ data, currentTarget }) {
  try {
    if (data.type === "finish") {
      // Zipformer needs right context for the final spoken frames.
      stream.acceptWaveform(16000, new Float32Array(6400));
      stream.inputFinished();
      const final = [...segments, decode()].filter(Boolean).join(" ");
      closeStream();
      currentTarget.close();
      self.postMessage({ type: "final", text: final });
      return;
    }
    stream.acceptWaveform(16000, data.samples);
    const text = decode();
    const endpoint = recognizer.isEndpoint(stream);
    if (endpoint) {
      if (text) segments.push(text);
      recognizer.reset(stream);
    }
    const partial = endpoint ? "" : text;
    if (partial !== previousText || (endpoint && text)) {
      previousText = partial;
      self.postMessage({ type: "transcript", final: segments.join(" "), partial });
    }
  } catch (err) {
    closeStream();
    currentTarget.close();
    self.postMessage({ type: "error", message: err?.message || String(err) });
  }
}

self.onmessage = async ({ data, ports }) => {
  try {
    if (data.type === "init") {
      const { initASRModule, createOnlineRecognizer } = await import(data.runtime);
      const cache = await caches.open(data.cacheName);
      const module = await initASRModule();
      for (const url of data.files) {
        const response = await cache.match(url, { ignoreSearch: true, ignoreVary: true });
        if (!response) throw new Error(`Model file missing in cache: ${url}`);
        const name = url.slice(url.lastIndexOf("/") + 1);
        module.FS_createDataFile("/", name, new Uint8Array(await response.arrayBuffer()), true, false, true);
      }
      recognizer = createOnlineRecognizer(module, {
        modelConfig: {
          transducer: {
            encoder: "/encoder.int8.onnx",
            decoder: "/decoder.int8.onnx",
            joiner: "/joiner.int8.onnx",
          },
          tokens: "/tokens.txt",
          numThreads: 1,
          debug: 0,
        },
        decodingMethod: "modified_beam_search",
        maxActivePaths: 4,
      });
      if (!recognizer.handle) throw new Error("VietNote initialization failed");
      self.postMessage({ type: "ready" });
    } else if (data.type === "start") {
      closeStream();
      stream = recognizer.createStream();
      segments = [];
      previousText = "";
      ports[0].onmessage = receiveAudio;
      self.postMessage({ type: "started" });
    }
  } catch (err) {
    self.postMessage({ type: "error", message: err?.message || String(err) });
  }
};
