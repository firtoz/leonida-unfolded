import type { StreetWebgpuStartup } from "../webgpu/street-webgpu-startup";

const secondMs = 1_000;

export function createStreetStartup(get: <T extends HTMLElement = HTMLElement>(id: string) => T) {
  const panel = get("street-startup");
  const path = get("street-startup-path");
  const label = get("street-startup-label");
  const detail = get("street-startup-detail");
  const count = get("street-startup-count");
  const elapsed = get("street-startup-elapsed");
  const bar = get<HTMLProgressElement>("street-startup-progress");
  let active: AbortController | undefined;

  function stop() {
    active?.abort();
    active = undefined;
  }

  function start() {
    stop();
    active = new AbortController();
    const { signal } = active;
    const began = performance.now();
    elapsed.textContent = "0s";
    panel.hidden = false;
    const timer = setInterval(() => {
      elapsed.textContent = `${Math.floor((performance.now() - began) / secondMs)}s`;
    }, secondMs);
    signal.addEventListener("abort", () => {
      clearInterval(timer);
      panel.hidden = true;
    });

    // A retry shares the elapsed time, but supersedes outstanding setup callbacks.
    let attempt = 0;
    function begin(renderer: "Render worker" | "Main thread", first: StreetWebgpuStartup) {
      const id = ++attempt;
      const update = (step: StreetWebgpuStartup) => {
        if (signal.aborted || id !== attempt) return;
        // Only the stage is a live region. Counts can change many times per second.
        if (label.textContent !== step.label) label.textContent = step.label;
        detail.textContent = step.detail ?? "";
        const { done, total } = step;
        if (done !== undefined && total !== undefined && total > 0) {
          bar.max = total;
          bar.value = done;
          count.textContent = `${done} of ${total}`;
        } else {
          bar.removeAttribute("value");
          bar.removeAttribute("max");
          count.textContent = "";
        }
      };
      if (!signal.aborted) path.textContent = `WebGPU · ${renderer}`;
      update(first);
      return update;
    }
    return { signal, begin };
  }

  return { start, stop };
}
