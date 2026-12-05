import manifest from "./vietnote-assets.json";
import {
  getVietNoteDownloadProgress,
  getVoiceStatus,
  setVietNoteDownloadProgress,
  setVoiceStatus,
} from "./voiceStatus";

const assetRoot = `/speech/vietnote/${manifest.version}`;
const cacheName = manifest.version;
const CACHE_MATCH_OPTIONS: CacheQueryOptions = { ignoreSearch: true, ignoreVary: true };
const DOWNLOAD_TIMEOUT_MS = 300_000;
const WORKER_READY_TIMEOUT_MS = 90_000;
const modelFiles = Object.entries(manifest.files).map(([name, size]) => ({ url: `${assetRoot}/model/${name}`, size }));
export const VIETNOTE_MODEL_TOTAL_BYTES = modelFiles.reduce((sum, file) => sum + file.size, 0);
export const VIETNOTE = "vietnote_local";
export const VIETNOTE_LOAD_ERROR = "Không thể chuẩn bị model Interviewly trên thiết bị này.";

let download: Promise<void> | undefined;
let progressHideTimer: ReturnType<typeof setTimeout> | undefined;
let consent: { resolve: () => void; reject: (error: Error) => void } | undefined;
let consentTask: Promise<void> | undefined;
let preflight: Promise<Worker> | undefined;
let preflightController: AbortController | undefined;
let warmWorker: Worker | undefined;
let warmTimer: ReturnType<typeof setTimeout> | undefined;

function finishConsent(error?: Error) {
  const pending = consent;
  consent = undefined;
  consentTask = undefined;
  if (error) pending?.reject(error);
  else pending?.resolve();
}

function supportsVietNote() {
  return "caches" in window && typeof Worker !== "undefined" && typeof AudioWorkletNode !== "undefined" &&
    typeof WebAssembly !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
}

async function hasVietNoteModel() {
  const cache = await caches.open(cacheName);
  const matches = await Promise.all(modelFiles.map(({ url }) => cache.match(url, CACHE_MATCH_OPTIONS)));
  return matches.every(Boolean);
}

export async function clearVietNoteCache() {
  releasePreparedVietNote();
  if ("caches" in window) {
    try {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name === cacheName || name.startsWith("vietnote-"))
          .map((name) => caches.delete(name)),
      );
    } catch (err) {
      console.warn("[VietNote] Failed to clear model cache:", err);
    }
  }
  setVietNoteDownloadProgress({
    loadedBytes: 0,
    totalBytes: VIETNOTE_MODEL_TOTAL_BYTES,
    percent: 0,
    phase: "idle",
  });
}

export async function resetAndRedownloadVietNoteModel() {
  await clearVietNoteCache();
  return acceptVietNoteDownload();
}

export async function checkVietNoteModel(prompt = false) {
  if (download) return;
  if (!supportsVietNote()) {
    setVoiceStatus("model", "unavailable");
    setVoiceStatus("stt:vietnote_local", "unavailable");
    return;
  }
  try {
    if (await hasVietNoteModel()) {
      setVoiceStatus("model", "ready");
      finishConsent();
    } else if (prompt && !getVoiceStatus("model")) {
      setVoiceStatus("model", "consent");
    } else if (getVoiceStatus("model") === "ready") {
      clearWarmWorker();
      setVoiceStatus("model", "consent");
    }
  } catch {
    setVoiceStatus("model", "error");
  }
}

export function requestVietNoteConsent() {
  if (supportsVietNote() && !download) setVoiceStatus("model", "consent");
}

export function declineVietNoteDownload() {
  setVoiceStatus("model", "deferred");
  finishConsent(new Error(VIETNOTE_LOAD_ERROR));
}

export function acceptVietNoteDownload() {
  setVoiceStatus("model", "downloading");
  download ??= (async () => {
    clearTimeout(progressHideTimer);
    const cache = await caches.open(cacheName);
    const loadedByUrl = new Map<string, number>();
    let lastEmit = 0;

    const emitProgress = (force = false) => {
      const now = Date.now();
      if (!force && now - lastEmit < 80) return;
      lastEmit = now;
      let loadedBytes = 0;
      for (const value of loadedByUrl.values()) loadedBytes += value;
      const clamped = Math.min(VIETNOTE_MODEL_TOTAL_BYTES, loadedBytes);
      const percent = VIETNOTE_MODEL_TOTAL_BYTES > 0
        ? Math.min(99, Math.floor((clamped / VIETNOTE_MODEL_TOTAL_BYTES) * 100))
        : 0;
      setVietNoteDownloadProgress({
        loadedBytes: clamped,
        totalBytes: VIETNOTE_MODEL_TOTAL_BYTES,
        percent,
        phase: "downloading",
      });
    };

    setVietNoteDownloadProgress({
      loadedBytes: 0,
      totalBytes: VIETNOTE_MODEL_TOTAL_BYTES,
      percent: 0,
      phase: "downloading",
    });

    const downloadSingleFile = async (url: string, size: number) => {
      if (await cache.match(url, CACHE_MATCH_OPTIONS)) {
        loadedByUrl.set(url, size);
        emitProgress(true);
        return;
      }

      let lastError: unknown;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          const response = await fetch(url, {
            credentials: "omit",
            signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
          });
          if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);
          const contentType = response.headers.get("content-type") || "";
          if (contentType.includes("text/html")) throw new Error(`Invalid asset content-type for ${url}`);
          const length = response.headers.get("content-length");
          const encoding = response.headers.get("content-encoding");
          if (!encoding && length && Number(length) !== size) {
            throw new Error(`Unexpected asset size (${length} != ${size}) for ${url}`);
          }

          if (!response.body) {
            const headers = new Headers(response.headers);
            headers.delete("content-encoding");
            headers.delete("vary");
            const blob = await response.blob();
            if (blob.size === 0) throw new Error(`Empty asset body for ${url}`);
            headers.set("content-length", String(blob.size));
            await cache.put(
              url,
              new Response(blob, { status: response.status, statusText: response.statusText, headers }),
            );
            loadedByUrl.set(url, size);
            emitProgress(true);
            return;
          }

          const reader = response.body.getReader();
          const chunks: BlobPart[] = [];
          let received = 0;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.byteLength > 0) {
              chunks.push(new Uint8Array(value));
              received += value.byteLength;
              loadedByUrl.set(url, Math.min(size, received));
              emitProgress();
            }
          }

          if (received === 0) throw new Error(`Empty streamed body for ${url}`);
          if (!encoding && received !== size) {
            throw new Error(`Incomplete download (${received} != ${size}) for ${url}`);
          }

          const headers = new Headers(response.headers);
          headers.delete("content-encoding");
          headers.delete("vary");
          headers.set("content-length", String(received));
          const cachedResponse = new Response(
            new Blob(chunks, { type: contentType || "application/octet-stream" }),
            { status: response.status, statusText: response.statusText, headers },
          );
          await cache.put(url, cachedResponse);
          loadedByUrl.set(url, size);
          emitProgress(true);
          return;
        } catch (err) {
          lastError = err;
          loadedByUrl.set(url, 0);
          emitProgress(true);
          if (attempt < 2) {
            console.warn(`[VietNote] Retry ${attempt} for ${url}:`, err);
            await new Promise((r) => setTimeout(r, 1000));
          }
        }
      }
      throw lastError instanceof Error ? lastError : new Error(`Download failed for ${url}`);
    };

    const results = await Promise.allSettled(
      modelFiles.map(({ url, size }) => downloadSingleFile(url, size)),
    );
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    if (rejected.length > 0) {
      console.warn("[VietNote] Model download failed:", rejected.map((r) => r.reason));
      throw new Error(VIETNOTE_LOAD_ERROR);
    }
    setVietNoteDownloadProgress({
      loadedBytes: VIETNOTE_MODEL_TOTAL_BYTES,
      totalBytes: VIETNOTE_MODEL_TOTAL_BYTES,
      percent: 100,
      phase: "ready",
    });
  })().then(() => {
    setVoiceStatus("model", "ready");
    finishConsent();
    clearTimeout(progressHideTimer);
    progressHideTimer = setTimeout(() => {
      const current = getVietNoteDownloadProgress();
      if (current.phase === "ready") {
        setVietNoteDownloadProgress({ ...current, phase: "idle" });
      }
    }, 2600);
  }, (error: unknown) => {
    setVoiceStatus("model", "error");
    const current = getVietNoteDownloadProgress();
    setVietNoteDownloadProgress({
      loadedBytes: current.loadedBytes,
      totalBytes: current.totalBytes || VIETNOTE_MODEL_TOTAL_BYTES,
      percent: current.percent,
      phase: "error",
    });
    finishConsent(error instanceof Error ? error : new Error(VIETNOTE_LOAD_ERROR));
    throw error;
  }).finally(() => {
    download = undefined;
  });
  return download;
}

async function requireVietNoteModel() {
  if (download) return download;
  if (await hasVietNoteModel()) {
    setVoiceStatus("model", "ready");
    return;
  }
  if (download) return download;
  if (getVoiceStatus("model") === "deferred") throw new Error(VIETNOTE_LOAD_ERROR);
  consentTask ??= new Promise<void>((resolve, reject) => { consent = { resolve, reject }; });
  requestVietNoteConsent();
  return consentTask;
}

type WorkerResult = {
  type: "ready" | "started" | "transcript" | "final" | "error";
  text?: string;
  final?: string;
  partial?: string;
  message?: string;
};

function waitFor(worker: Worker, type: WorkerResult["type"], timeoutMs: number, signal?: AbortSignal) {
  return new Promise<WorkerResult>((resolve, reject) => {
    const timer = setTimeout(() => fail("VietNote worker timeout"), timeoutMs);
    function cleanup() {
      clearTimeout(timer);
      worker.removeEventListener("message", receive);
      worker.removeEventListener("error", onWorkerError);
      signal?.removeEventListener("abort", onAbort);
    }
    function fail(reason?: string) {
      cleanup();
      if (reason) console.warn("[VietNote]", reason);
      reject(new Error(VIETNOTE_LOAD_ERROR));
    }
    function onWorkerError(ev: ErrorEvent) {
      fail(ev.message || "Worker error");
    }
    function onAbort() {
      fail("Aborted");
    }
    function receive({ data }: MessageEvent<WorkerResult>) {
      if (data.type === "error") fail(data.message || "Worker reported error");
      if (data.type !== type) return;
      cleanup();
      resolve(data);
    }
    worker.addEventListener("message", receive);
    worker.addEventListener("error", onWorkerError);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

export function releasePreparedVietNote() {
  preflightController?.abort();
  preflightController = undefined;
  preflight = undefined;
  clearWarmWorker();
}

function clearWarmWorker() {
  clearTimeout(warmTimer);
  warmWorker?.terminate();
  warmWorker = undefined;
}

function keepWarm(worker: Worker) {
  clearWarmWorker();
  warmWorker = worker;
  warmTimer = setTimeout(clearWarmWorker, 90_000);
}

async function prepareWorker(signal?: AbortSignal) {
  const worker = new Worker("/speech/vietnote-worker.js", { type: "module" });
  try {
    const ready = waitFor(worker, "ready", WORKER_READY_TIMEOUT_MS, signal);
    worker.postMessage({
      type: "init",
      runtime: `${assetRoot}/runtime/index.js`,
      cacheName,
      files: modelFiles.map(({ url }) => new URL(url, location.origin).href),
    });
    await ready;
    return worker;
  } catch (error) {
    worker.terminate();
    // If cached files were missing/corrupted, invalidate cache so next retry downloads cleanly.
    if (!signal?.aborted && "caches" in window) {
      void caches.delete(cacheName).catch(() => {});
      setVoiceStatus("model", "error");
    }
    throw error;
  }
}

export async function prepareVietNote() {
  if (!supportsVietNote()) {
    setVoiceStatus("stt:vietnote_local", "unavailable");
    throw new Error(VIETNOTE_LOAD_ERROR);
  }
  if (warmWorker) return;
  if (!preflight) {
    const controller = new AbortController();
    preflightController = controller;
    preflight = (async () => {
      await requireVietNoteModel();
      if (controller.signal.aborted) throw new Error(VIETNOTE_LOAD_ERROR);
      setVoiceStatus("stt:vietnote_local", "checking");
      const worker = await prepareWorker(controller.signal);
      keepWarm(worker);
      setVoiceStatus("stt:vietnote_local", "ready");
      return worker;
    })().catch((error: unknown) => {
      if (!controller.signal.aborted && getVoiceStatus("model") !== "deferred") {
        setVoiceStatus("stt:vietnote_local", "error");
      }
      throw error;
    }).finally(() => {
      if (preflightController === controller) {
        preflight = undefined;
        preflightController = undefined;
      }
    });
  }
  await preflight;
}

export interface VietNoteCapture {
  finish(): Promise<string>;
  abort(): void;
}

export async function startVietNoteCapture(
  stream: MediaStream,
  onTranscript: (final: string, partial: string) => void,
  onError: () => void,
): Promise<VietNoteCapture> {
  if (!warmWorker) await prepareVietNote();
  clearTimeout(warmTimer);
  const worker = warmWorker ?? await prepareWorker();
  if (worker === warmWorker) warmWorker = undefined;
  const abortController = new AbortController();
  let context: AudioContext | undefined;
  let node: AudioWorkletNode | undefined;
  let active = true;
  let finishing = false;
  function receive({ data }: MessageEvent<WorkerResult>) {
    if (data.type === "transcript") onTranscript(data.final ?? "", data.partial ?? "");
    if (data.type === "error" && !finishing) reportError();
  }
  function reportError() {
    setVoiceStatus("stt:vietnote_local", "error");
    onError();
  }
  function close(reuse: boolean) {
    if (!active) return;
    active = false;
    abortController.abort();
    worker.removeEventListener("message", receive);
    worker.removeEventListener("error", reportError);
    node?.port.close();
    node?.disconnect();
    void context?.close().catch(() => {});
    if (reuse) keepWarm(worker);
    else worker.terminate();
  }
  try {
    context = new AudioContext();
    await context.audioWorklet.addModule("/speech/vietnote-worklet.js");
    await context.resume();
    const channel = new MessageChannel();
    const started = waitFor(worker, "started", 5000);
    worker.postMessage({ type: "start" }, [channel.port1]);
    await started;
    node = new AudioWorkletNode(context, "vietnote-capture", { channelCount: 1, channelCountMode: "explicit" });
    node.port.postMessage("connect", [channel.port2]);
    node.onprocessorerror = reportError;
    worker.addEventListener("message", receive);
    worker.addEventListener("error", reportError);
    const silence = context.createGain();
    silence.gain.value = 0;
    context.createMediaStreamSource(stream).connect(node).connect(silence).connect(context.destination);
    setVoiceStatus("stt:vietnote_local", "ready");
    return {
      async finish() {
        if (!active || finishing) return "";
        finishing = true;
        try {
          const pending = waitFor(worker, "final", 8000, abortController.signal);
          node?.port.postMessage("finish");
          const result = await pending;
          close(true);
          return result.text ?? "";
        } catch (error) {
          if (active) setVoiceStatus("stt:vietnote_local", "error");
          close(false);
          throw error;
        }
      },
      abort() { close(false); },
    };
  } catch (error) {
    setVoiceStatus("stt:vietnote_local", "error");
    close(false);
    throw error;
  }
}
