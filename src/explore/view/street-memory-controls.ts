import {
  isStreetWebgpuResidency,
  streetWebgpuDefaultResidency,
  streetWebgpuMemory,
  streetWebgpuResidency,
  type StreetWebgpuResidency,
  type StreetWebgpuResidencyPreset,
} from "../webgpu/street-webgpu-constants";
import { validStreetWebgpuBudget } from "../webgpu/street-webgpu-cache-budget";

type Preference =
  | { mode: StreetWebgpuResidencyPreset; setting: StreetWebgpuResidencyPreset; value: string }
  | { mode: "limit"; setting: { limitMiB: number }; value: string }
  | {
      mode: "reserve";
      setting: { limitMiB: number };
      value: string;
      totalMiB: number;
      reserveMiB: number;
    };

const { bytesPerMiB, miBPerGiB, minimumBytes } = streetWebgpuMemory;

function customLimit(limitMiB: number): Preference | undefined {
  if (validStreetWebgpuBudget(limitMiB))
    return { mode: "limit", setting: { limitMiB }, value: limitMiB + "MiB" };
}
function withReserve(totalMiB: number, reserveMiB: number): Preference | undefined {
  const limitMiB = totalMiB - reserveMiB;
  if (
    validStreetWebgpuBudget(totalMiB) &&
    Number.isSafeInteger(reserveMiB) &&
    reserveMiB > 0 &&
    validStreetWebgpuBudget(limitMiB)
  )
    return {
      mode: "reserve",
      setting: { limitMiB },
      totalMiB,
      reserveMiB,
      value: totalMiB + "MiB-" + reserveMiB + "MiB",
    };
}

// Preserve whole MiB across local preferences, links and worker messages.
export function streetMemoryPreference(value: string | null): Preference {
  const match = /^(\d+)MiB(?:-(\d+)MiB)?$/.exec(value ?? "");
  if (match) {
    const budget =
      match[2] === undefined
        ? customLimit(Number(match[1]))
        : withReserve(Number(match[1]), Number(match[2]));
    if (budget) return budget;
  }
  const mode = isStreetWebgpuResidency(value) ? value : streetWebgpuDefaultResidency;
  return { mode, setting: mode, value: mode };
}

export function streetMemoryTarget(totalGiB: number, reserveGiB?: number) {
  const totalMiB = Math.floor(totalGiB * miBPerGiB);
  return reserveGiB === undefined
    ? customLimit(totalMiB)
    : withReserve(totalMiB, Math.ceil(reserveGiB * miBPerGiB));
}

export function createStreetMemoryControls(
  get: <T extends HTMLElement = HTMLElement>(id: string) => T,
  saved: string | null,
  change: (value: string) => void,
) {
  const group = get("street-memory-controls");
  const select = get<HTMLSelectElement>("street-webgpu-residency");
  const custom = get("street-memory-custom");
  const limit = get<HTMLInputElement>("street-memory-limit");
  const total = get<HTMLInputElement>("street-memory-total");
  const reserve = get<HTMLInputElement>("street-memory-reserve");
  const result = get<HTMLOutputElement>("street-memory-result");
  const apply = get<HTMLButtonElement>("street-memory-apply");
  const cancel = get<HTMLButtonElement>("street-memory-cancel");
  const note = get("street-webgpu-residency-note");
  let current = streetMemoryPreference(saved);
  const restart = "Changes restart Explore at the current view.";
  const inputs = [limit, total, reserve];

  function read() {
    return select.value === "reserve"
      ? streetMemoryTarget(total.valueAsNumber, reserve.valueAsNumber)
      : streetMemoryTarget(limit.valueAsNumber);
  }
  function update() {
    const next = read();
    apply.disabled = !next || next.value === current.value;
    if (next && typeof next.setting !== "string") {
      const { limitMiB } = next.setting;
      result.value =
        "Explore target · " +
        Number((limitMiB / miBPerGiB).toFixed(3)) +
        " GiB (" +
        limitMiB +
        " MiB)";
    } else if (inputs.some((field) => !field.disabled && !field.value)) {
      result.value =
        select.value === "reserve"
          ? "Enter the GPU total and the amount to set aside."
          : "Enter a target in GiB.";
    } else if (select.value === "reserve" && !(reserve.valueAsNumber > 0)) {
      result.value = "Set aside more than zero GiB.";
    } else {
      result.value = "Allow at least " + minimumBytes / bytesPerMiB + " MiB for Explore.";
    }
  }
  function display() {
    const mode = select.value;
    custom.hidden = isStreetWebgpuResidency(mode);
    if (isStreetWebgpuResidency(mode)) {
      const { geometryBytes, textureBytes } = streetWebgpuResidency[mode];
      const info =
        mode === "uncapped"
          ? "Uses available memory and adapts to allocation pressure."
          : geometryBytes / bytesPerMiB +
            " MiB for meshes and " +
            textureBytes / bytesPerMiB +
            " MiB for textures.";
      note.textContent = info + " " + restart;
      return;
    }
    for (const field of inputs) {
      field.disabled = mode === "reserve" ? field === limit : field !== limit;
      field.parentElement!.hidden = field.disabled;
    }
    note.textContent =
      "Targets tracked GPU allocations. Temporary work and driver overhead can use more. " +
      restart;
    update();
  }
  function restore() {
    select.value = current.mode;
    limit.value = current.mode === "limit" ? String(current.setting.limitMiB / miBPerGiB) : "";
    total.value = current.mode === "reserve" ? String(current.totalMiB / miBPerGiB) : "";
    reserve.value = current.mode === "reserve" ? String(current.reserveMiB / miBPerGiB) : "";
    display();
  }
  function commit(next: Preference | undefined) {
    if (!next || next.value === current.value) return;
    current = next;
    restore();
    change(current.value);
  }
  select.onchange = () => {
    if (isStreetWebgpuResidency(select.value)) commit(streetMemoryPreference(select.value));
    display();
  };
  for (const field of inputs) {
    field.setAttribute("aria-describedby", result.id + " " + note.id);
    field.oninput = update;
    field.onkeydown = (event) => {
      if (event.key === "Enter" || event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (event.key === "Enter") commit(read());
        else {
          restore();
          select.focus();
        }
      }
    };
  }
  apply.onclick = () => commit(read());
  cancel.onclick = () => {
    restore();
    select.focus();
  };
  restore();
  return {
    read: (): StreetWebgpuResidency => current.setting,
    contains: (target: EventTarget | null) => target instanceof Node && group.contains(target),
  };
}
