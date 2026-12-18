// Probe all interfaces concurrently. Deliver at most one provisional selection.
// Keep discovery single-flight until all probes settle, so retries cannot stack.
export async function probeProtocols<T>(
  devices: T[],
  probe: (device: T) => Promise<number>,
  first?: (device: T, protocol: number) => Promise<void>,
) {
  let claimed = false;
  return Promise.all(
    devices.map(async (device) => {
      const version = await probe(device);
      if (first && !claimed && version > 0) {
        claimed = true;
        await first(device, version);
      }
      return version;
    }),
  );
}
