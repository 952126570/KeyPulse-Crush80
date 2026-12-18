import {frameAt} from './programs';
import {fromHex, writeScene} from './scenes';
// Transient frames never issue VIA SAVE. Restore the original values on stop.
export function dynamic(
  kind: number,
  base: number[],
  api: any,
  active: () => boolean,
  preview: (v: number[]) => void,
  finish: (err: string) => void,
  params: () => number[],
  paused: () => boolean = () => false,
) {
  let stream: MediaStream | undefined,
    ctx: AudioContext | undefined,
    stop = false,
    prev = base.slice(),
    timer: ReturnType<typeof setTimeout>,
    done = false,
    running = false,
    ending = false;
  const startTime = performance.now();
  let lastKey = -Infinity;
  const press = (e: KeyboardEvent) => {
    if (!e.repeat) lastKey = performance.now();
  };
  if (kind === 8) window.addEventListener('keydown', press);
  function release() {
    window.removeEventListener('keydown', press);
    stream?.getTracks().forEach((t) => t.stop());
    if (ctx && ctx.state !== 'closed') void ctx.close();
    ctx = undefined;
    clearTimeout(timer);
  }
  async function end(error = '') {
    stop = true;
    release();
    if (running || done || ending) return;
    ending = true;
    try {
      if (active() && prev.join() !== base.join())
        await writeScene(api, prev, base, active, false);
    } catch {
      error = '恢复失败，请重新读取';
    }
    done = true;
    finish(error);
  }
  async function start() {
    let frame = () =>
      frameAt(
        kind,
        performance.now() - startTime,
        params(),
        performance.now() - lastKey,
      );
    try {
      if (kind >= 10) {
        stream = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: kind === 10,
        });
        if (stop) {
          release();
          return;
        }
        if (kind === 10) {
          stream.getVideoTracks().forEach((t) => t.stop());
          if (!stream.getAudioTracks().length) throw Error();
          ctx = new AudioContext();
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          ctx.createMediaStreamSource(stream).connect(analyser);
          const buf = new Uint8Array(256);
          frame = () => {
            analyser.getByteFrequencyData(buf);
            return [
              Math.round((Math.max(...buf.slice(1, 55)) / 255) * params()[0]),
              6,
              ...params().slice(2),
            ];
          };
        } else {
          const video = document.createElement('video');
          video.srcObject = stream;
          video.muted = true;
          await video.play();
          const canvas = document.createElement('canvas');
          canvas.width = 16;
          canvas.height = 9;
          const c = canvas.getContext('2d', {willReadFrequently: true})!;
          frame = () => {
            c.drawImage(video, 0, 0, 16, 9);
            const pixels = c.getImageData(0, 0, 16, 9).data;
            const rgb = [0, 0, 0];
            for (let i = 0; i < pixels.length; i += 4)
              for (let j = 0; j < 3; j++) rgb[j] += pixels[i + j];
            const v = fromHex(
              '#' +
                rgb
                  .map((x) =>
                    Math.round(x / 144)
                      .toString(16)
                      .padStart(2, '0'),
                  )
                  .join(''),
              base,
            );
            v[1] = 6;
            v[0] = Math.round((params()[0] * v[0]) / 9);
            return v;
          };
        }
        stream.getTracks().forEach((t) => (t.onended = () => void end()));
      }
      const tick = async () => {
        if (stop || !active()) {
          void end();
          return;
        }
        if (paused()) {
          timer = setTimeout(tick, 120);
          return;
        }
        running = true;
        try {
          const next = frame();
          await writeScene(api, prev, next, active, false, (i, bytes) => {
            prev.splice(i, bytes.length, ...bytes);
          });
          if (!stop) preview(next);
        } catch {
          running = false;
          void end('动态灯光中断，请重新读取');
          return;
        }
        running = false;
        if (stop) void end();
        else
          timer = setTimeout(
            tick,
            (kind === 11 ? 350 : kind === 10 ? 115 : 100) +
              (api.backgroundDelay?.() ?? 0),
          );
      };
      void tick();
    } catch {
      void end('未能启动，请检查授权或设备状态');
    }
  }
  void Promise.resolve().then(() => {
    if (!stop) return start();
  });
  return () => void end();
}
