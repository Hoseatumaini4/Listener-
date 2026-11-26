// Records standalone audio files of ~30 s by restarting MediaRecorder, because
// the fragments produced by "timeslice" cannot be decoded on their own.
const TYPES = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];

export const supported = () => Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

export function createRecorder({ onChunk, onState, onError, segmentMs = 30_000, baseMs = 0 }) {
  let stream, current, timer, audioContext, analyser, wakeLock;
  let status = 'idle';
  let totalMs = baseMs;
  let startedAt = 0;
  const saves = new Set();
  const mimeType = TYPES.find((t) => window.MediaRecorder?.isTypeSupported(t));
  const elapsed = () => totalMs + (status === 'recording' ? performance.now() - startedAt : 0);
  const set = (s) => { status = s; onState(s); };

  function beginPiece() {
    const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 48_000 });
    const parts = [];
    const from = elapsed();
    const began = performance.now();
    let ended = 0;
    let resolve;
    const done = new Promise((r) => (resolve = r));
    recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    recorder.onerror = () => interrupt('The device stopped the recorder.');
    recorder.onstop = async () => {
      const durationMs = Math.min((ended || performance.now()) - began, 120_000);
      const type = (recorder.mimeType || mimeType || parts[0]?.type || 'audio/webm').split(';')[0];
      try {
        if (parts.length && durationMs > 600) await onChunk({ blob: new Blob(parts, { type }), startedMs: from, durationMs });
      } catch (e) { onError(`Could not save a piece of audio: ${e.message}`); }
      resolve();
    };
    recorder.start();
    saves.add(done);
    done.then(() => saves.delete(done));
    current = { end() { ended = performance.now(); if (recorder.state !== 'inactive') recorder.stop(); } };
    timer = setTimeout(rotate, segmentMs);
  }
  function endPiece() {
    clearTimeout(timer);
    current?.end();
    current = null;
  }
  function rotate() {
    if (status !== 'recording') return;
    endPiece();
    try { beginPiece(); } catch { interrupt('Recording could not continue.'); }
  }
  async function lockScreen() {
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { wakeLock = null; }
  }
  function release() {
    stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    stream = null;
    audioContext?.close().catch(() => {});
    audioContext = analyser = null;
    wakeLock?.release().catch(() => {});
  }
  function interrupt(reason) {
    if (status !== 'recording') return;
    totalMs = elapsed();
    endPiece();
    release();
    set('interrupted');
    onError(`${reason} Audio captured so far is kept. Tap Resume to continue.`);
  }
  async function start() {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    stream.getAudioTracks()[0].onended = () => interrupt('The microphone was taken away (a call or another app).');
    try {
      audioContext = new (window.AudioContext || window.webkitAudioContext)();
      audioContext.resume().catch(() => {});
      analyser = audioContext.createAnalyser();
      analyser.fftSize = 512;
      audioContext.createMediaStreamSource(stream).connect(analyser);
    } catch { analyser = null; }
    startedAt = performance.now();
    status = 'recording';
    beginPiece();
    set('recording');
    lockScreen();
  }
  function onVisibility() {
    if (status !== 'recording') return;
    const track = stream?.getAudioTracks()[0];
    if (document.hidden) rotate(); // save what we have before the system may suspend us
    else if (!track || track.readyState === 'ended' || track.muted) interrupt('Recording was suspended while the app was in the background.');
    else { audioContext?.resume().catch(() => {}); lockScreen(); }
  }
  document.addEventListener('visibilitychange', onVisibility);

  return {
    start,
    pause() {
      if (status !== 'recording') return;
      totalMs = elapsed();
      status = 'paused';
      endPiece();
      release(); // the microphone indicator turns off while paused
      set('paused');
    },
    resume: () => start(),
    async stop() {
      if (status === 'recording') totalMs = elapsed();
      status = 'stopped';
      endPiece();
      await Promise.all([...saves]);
      release();
      document.removeEventListener('visibilitychange', onVisibility);
      set('stopped');
    },
    elapsed,
    status: () => status,
    analyser: () => analyser,
  };
}
