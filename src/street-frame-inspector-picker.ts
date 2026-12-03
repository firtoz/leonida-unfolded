import type { StreetInspectionRegion } from "./street-frame-inspector";

export function pickStreetInspectionRegion(
  host: HTMLElement,
  bounds: DOMRect,
  mode: "pixel" | "rectangle",
  onPick: (region: StreetInspectionRegion) => void,
  onCancel: () => void,
) {
  const overlay = document.createElement("div");
  overlay.className = "frame-inspector-picker";
  overlay.tabIndex = 0;
  overlay.setAttribute(
    "aria-label",
    mode === "pixel" ? "Pick one frame pixel" : "Drag a frame rectangle",
  );
  Object.assign(overlay.style, {
    left: `${bounds.left}px`,
    top: `${bounds.top}px`,
    width: `${bounds.width}px`,
    height: `${bounds.height}px`,
  });
  const outline = document.createElement("div");
  outline.hidden = true;
  overlay.append(outline);
  host.append(overlay);
  overlay.focus({ preventScroll: true });

  const location = (event: PointerEvent): [number, number] => [
    Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)),
    Math.max(0, Math.min(1, (event.clientY - bounds.top) / bounds.height)),
  ];
  let dragging: { id: number; start: [number, number] } | undefined;
  let probing = false;
  let imageUrl: string | undefined;
  const region = (start: [number, number], end: [number, number]): StreetInspectionRegion => ({
    left: Math.min(start[0], end[0]),
    top: Math.min(start[1], end[1]),
    right: Math.max(start[0], end[0]),
    bottom: Math.max(start[1], end[1]),
  });
  const mark = ({ left, top, right, bottom }: StreetInspectionRegion) => {
    outline.hidden = false;
    Object.assign(outline.style, {
      left: `${left * 100}%`,
      top: `${top * 100}%`,
      width: `${(right - left) * 100}%`,
      height: `${(bottom - top) * 100}%`,
      minWidth: "1px",
      minHeight: "1px",
    });
  };
  overlay.onpointerdown = (event) => {
    if (event.button !== 0 || probing) return;
    event.preventDefault();
    overlay.setPointerCapture(event.pointerId);
    dragging = { id: event.pointerId, start: location(event) };
  };
  overlay.onpointermove = (event) => {
    if (mode === "rectangle" && dragging?.id === event.pointerId)
      mark(region(dragging.start, location(event)));
  };
  overlay.onpointerup = (event) => {
    if (dragging?.id !== event.pointerId) return;
    const end = location(event);
    const selected = region(mode === "pixel" ? end : dragging.start, end);
    dragging = undefined;
    probing = true;
    overlay.dataset.probing = "";
    mark(selected);
    onPick(selected);
  };
  overlay.onpointercancel = onCancel;
  overlay.onkeydown = (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onCancel();
  };
  return {
    freeze(image: Blob | null) {
      if (!image || !overlay.isConnected) return;
      if (imageUrl) URL.revokeObjectURL(imageUrl);
      imageUrl = URL.createObjectURL(image);
      overlay.style.backgroundImage = `url("${imageUrl}")`;
    },
    dispose() {
      if (imageUrl) URL.revokeObjectURL(imageUrl);
      overlay.remove();
    },
  };
}
