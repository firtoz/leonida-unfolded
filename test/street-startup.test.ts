import { expect, test } from "bun:test";
import { createStreetStartup } from "../src/explore/view/street-startup";

function startupPanel() {
  const bar = {
    value: undefined as number | undefined,
    max: undefined as number | undefined,
    removeAttribute(name: string) {
      if (name === "value") this.value = undefined;
      if (name === "max") this.max = undefined;
    },
  };
  const fields = {
    "street-startup": { hidden: true },
    "street-startup-path": { textContent: "" },
    "street-startup-label": { textContent: "" },
    "street-startup-detail": { textContent: "" },
    "street-startup-count": { textContent: "" },
    "street-startup-elapsed": { textContent: "" },
    "street-startup-progress": bar,
  };
  const ui = createStreetStartup(
    <T extends HTMLElement>(id: string) => fields[id as keyof typeof fields] as unknown as T,
  );
  return { ui, fields, bar };
}

test("Explore shows progress for the current WebGPU batch and clears it between stages", () => {
  const { ui, fields, bar } = startupPanel();
  const session = ui.start();
  try {
    const update = session.begin("Render worker", { label: "Starting" });
    expect(fields["street-startup"].hidden).toBeFalse();
    expect(fields["street-startup-path"].textContent).toContain("Render worker");
    expect(bar.value).toBeUndefined();
    update({ label: "Preparing", detail: "Water", done: 0, total: 3 });
    expect(bar.value).toBe(0);
    update({ label: "Preparing", detail: "Terrain", done: 2, total: 3 });
    expect([bar.value, bar.max]).toEqual([2, 3]);
    expect(fields["street-startup-count"].textContent).toBe("2 of 3");
    expect(fields["street-startup-detail"].textContent).toBe("Terrain");
    update({ label: "Opening" });
    expect(fields["street-startup-count"].textContent).toBe("");
    expect(fields["street-startup-detail"].textContent).toBe("");
    expect(bar.value).toBeUndefined();
    expect(bar.max).toBeUndefined();
  } finally {
    ui.stop();
  }
  expect(session.signal.aborted).toBeTrue();
  expect(fields["street-startup"].hidden).toBeTrue();
});

test("a retry or new Explore session ignores late setup messages", () => {
  const { ui, fields, bar } = startupPanel();
  try {
    const first = ui.start();
    const worker = first.begin("Render worker", { label: "Starting" });
    const main = first.begin("Main thread", { label: "Retrying" });
    worker({ label: "Late worker", done: 1, total: 1 });
    expect(fields["street-startup-label"].textContent).toBe("Retrying");
    expect(fields["street-startup-path"].textContent).toContain("Main thread");
    expect(first.signal.aborted).toBeFalse();
    const second = ui.start();
    expect(first.signal.aborted).toBeTrue();
    const fresh = second.begin("Render worker", { label: "Reopened" });
    main({ label: "Late main", done: 1, total: 1 });
    expect(fields["street-startup-label"].textContent).toBe("Reopened");
    expect(bar.value).toBeUndefined();
    ui.stop();
    fresh({ label: "Late after close" });
    expect(fields["street-startup"].hidden).toBeTrue();
    expect(fields["street-startup-label"].textContent).toBe("Reopened");
  } finally {
    ui.stop();
  }
});
