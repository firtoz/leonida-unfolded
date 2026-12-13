import { type StreetConditions, conditionRanges } from "../lighting/street-conditions";

export function createStreetConditionControls(
  panel: HTMLElement,
  solarDirection: () => readonly [number, number, number],
  change: () => void,
) {
  function slider(id: string, name: string, limit: number, unit: string, minimum = 0) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    const output = document.createElement("output");
    input.type = "range";
    input.min = String(minimum);
    input.max = String(limit);
    // Preserve the precise values of a pasted camera link.
    input.step = "any";
    input.id = "street-" + id;
    input.setAttribute("aria-label", name);
    output.htmlFor.add(input.id);
    label.className = "street-condition-range";
    label.append(name, output, input);
    panel.append(label);
    const set = (value: number) => {
      input.valueAsNumber = value;
      output.value = Number(input.valueAsNumber.toFixed(2)) + unit;
      input.setAttribute("aria-valuetext", output.value);
    };
    input.oninput = () => {
      set(input.valueAsNumber);
      change();
    };
    return { set, read: () => input.valueAsNumber, label };
  }

  const strength = slider("wind-strength", "Wind strength", conditionRanges.percent, "%");
  const heading = slider("wind-heading", "Wind toward", conditionRanges.bearing, "°");
  const wetness = slider("ground-wetness", "Surface wetness", conditionRanges.percent, "%");
  function checkbox(id: string, text: string) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.id = "street-" + id;
    input.type = "checkbox";
    label.className = "street-fps-option";
    label.append(input, text);
    panel.append(label);
    return input;
  }
  const varied = checkbox("wind-field", "Vary wind across plants");
  const phase = slider("wind-phase", "Wind phase", conditionRanges.windPhaseSeconds, " s");
  varied.onchange = () => {
    phase.label.hidden = !varied.checked;
    change();
  };
  const film = checkbox("filmic", "Filmic tone mapping");
  const exposure = slider(
    "exposure",
    "Exposure",
    conditionRanges.exposureStops,
    " EV",
    -conditionRanges.exposureStops,
  );
  film.onchange = () => {
    exposure.label.hidden = !film.checked;
    change();
  };
  const manual = checkbox("manual-sun", "Set sun direction");
  const azimuth = slider("sun-azimuth", "Sun azimuth", conditionRanges.bearing, "°");
  const elevation = slider("sun-elevation", "Sun elevation", conditionRanges.elevation, "°");
  function showAngles() {
    azimuth.label.hidden = elevation.label.hidden = !manual.checked;
  }
  manual.onchange = () => {
    if (manual.checked) {
      const [east, north, up] = solarDirection();
      azimuth.set(((Math.atan2(east, north) * 180) / Math.PI + 360) % 360);
      elevation.set((Math.asin(Math.max(0, Math.min(1, up))) * 180) / Math.PI);
    }
    showAngles();
    change();
  };
  function apply(conditions: StreetConditions = {}) {
    heading.set(conditions.wind?.[0] ?? 0);
    strength.set(conditions.wind?.[1] ?? 0);
    varied.checked = conditions.windPhase !== undefined;
    phase.label.hidden = !varied.checked;
    phase.set(conditions.windPhase ?? 0);
    wetness.set(conditions.wetness ?? 0);
    film.checked = conditions.exposure !== undefined;
    exposure.label.hidden = !film.checked;
    exposure.set(conditions.exposure ?? 0);
    manual.checked = !!conditions.sun;
    if (conditions.sun) {
      azimuth.set(conditions.sun[0]);
      elevation.set(conditions.sun[1]);
    }
    showAngles();
  }
  const clear = document.createElement("button");
  clear.type = "button";
  clear.textContent = "Reset conditions";
  clear.onclick = () => {
    apply();
    change();
  };
  panel.append(clear);
  apply();

  function read(): StreetConditions {
    return {
      wind: strength.read() ? [heading.read(), strength.read()] : undefined,
      windPhase: varied.checked ? phase.read() : undefined,
      wetness: wetness.read(),
      exposure: film.checked ? exposure.read() : undefined,
      sun: manual.checked ? [azimuth.read(), elevation.read()] : undefined,
    };
  }
  return { apply, read };
}
