export type StreetWebgpuStartup = {
  label: string;
  detail?: string;
  done?: number;
  total?: number;
};

// Each batch reports only the work submitted for this device. Group related
// jobs by name so a slower one remains visible after its siblings finish.
export function streetWebgpuStartupBatch(
  label: string,
  onStartup?: (progress: StreetWebgpuStartup) => void,
) {
  const pending = new Map<number, string>();
  let total = 0;
  let active = false;
  function update() {
    const [first, second, more] = new Set(pending.values());
    const detail = more
      ? `Waiting for ${first}, ${second} and more`
      : second
        ? `Waiting for ${first} and ${second}`
        : first
          ? `Waiting for ${first}`
          : undefined;
    onStartup?.({ label, detail, done: total - pending.size, total });
  }
  function fail(error: unknown): never {
    active = false;
    throw error;
  }
  function track<T>(family: string, job: Promise<T>) {
    if (!onStartup) return job;
    const id = total++;
    pending.set(id, family);
    return job.then((result) => {
      if (active) {
        pending.delete(id);
        update();
      }
      return result;
    }, fail);
  }
  function all<T extends readonly unknown[] | []>(jobs: T) {
    const result = Promise.all(jobs);
    if (!onStartup || !total) return result;
    active = true;
    update();
    return result.catch(fail);
  }
  return { track, all };
}
