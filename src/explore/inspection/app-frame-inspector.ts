import { createStreetFrameInspectorPanel } from "./street-frame-inspector-panel";
import { pickStreetInspectionRegion } from "./street-frame-inspector-picker";
import type { StreetWebgpuPreview } from "../webgpu/street-webgpu-preview";
import type { StreetView } from "../view/street-view";

export function mountStreetFrameInspector(
  preview: StreetWebgpuPreview,
  streetView: Pick<StreetView, "redraw" | "destination" | "lockInspectionCamera">,
  get: <T extends HTMLElement = HTMLElement>(id: string) => T,
) {
  const streetFrameButton = get<HTMLButtonElement>("street-frame-inspector-toggle");
  const streetFrameHost = get("street-frame-inspector-host");
  const redraw = () => streetView?.redraw();
  const frameLayout = get("street-frame-layout");
  const viewport = get("street-frame-viewport");
  let mounted = true;
  let captureSerial = 0;
  let capturedCamera: string | undefined;
  let stepping = false;
  let picker: ReturnType<typeof pickStreetInspectionRegion> | undefined;
  const closePicker = () => {
    if (!picker) return;
    picker.dispose();
    picker = undefined;
    preview.cancelFrameInspectionPick();
    if (!stepping) unlockCamera();
    redraw();
  };
  const cameraKey = () => JSON.stringify(streetView?.destination());
  const unlockCamera = () => {
    streetView?.lockInspectionCamera();
    streetFrameButton.title = "";
  };
  const lockCamera = () => {
    streetView?.lockInspectionCamera(() => {
      closePicker();
      captureSerial++;
      capturedCamera = undefined;
      preview.clearFrameInspection();
      panel.stopStepping("Camera changed. Capture again to step through draws.");
    });
    streetFrameButton.title = "Camera locked during frame inspection";
  };
  // Scale the complete presentation while retaining the renderer's original
  // viewport size, aspect, and pixel-dependent draw selection.
  const fitFrame = () => {
    if (!mounted || streetFrameHost.hidden) return;
    const { clientWidth, clientHeight } = frameLayout;
    if (!clientWidth || !clientHeight) return;
    const scale = Math.min(
      viewport.clientWidth / clientWidth,
      viewport.clientHeight / clientHeight,
    );
    frameLayout.style.setProperty("--street-frame-scale", String(scale));
  };
  const resize = new ResizeObserver(() => {
    fitFrame();
    closePicker();
  });
  resize.observe(frameLayout);
  resize.observe(viewport);
  const panel = createStreetFrameInspectorPanel({
    capture: () => {
      closePicker();
      const serial = ++captureSerial;
      lockCamera();
      preview.captureFrameInspection(async (frame, textures) => {
        const image = await preview.captureFrameInspectionImage().catch(() => null);
        if (!mounted || serial !== captureSerial) return;
        capturedCamera = cameraKey();
        unlockCamera();
        panel.setTextureCatalog(textures);
        panel.setFrame({ ...frame, camera: streetView?.destination() }, image ?? undefined);
      });
      redraw();
    },
    setView: (view) => {
      closePicker();
      stepping = view.mode !== "normal" && view.draw !== undefined;
      if (stepping && capturedCamera !== cameraKey()) {
        panel.stopStepping("Camera changed. Capture again to step through draws.");
        return false;
      }
      if (stepping) lockCamera();
      else unlockCamera();
      preview.setFrameInspectionView(
        view,
        stepping
          ? () => {
              if (!mounted) return;
              panel.stopStepping("This draw changed. Capture again to inspect the current frame.");
            }
          : undefined,
      );
      redraw();
      return true;
    },
    clear: () => {
      closePicker();
      captureSerial++;
      capturedCamera = undefined;
      unlockCamera();
      preview.clearFrameInspection();
      redraw();
    },
    captureImage: () => preview.captureNextFrameInspectionImage(redraw),
    cancelPick: closePicker,
    pick: (mode) => {
      closePicker();
      if (capturedCamera !== cameraKey()) {
        panel.setStatus("Camera changed. Capture again to pick a region.");
        return;
      }
      const bounds = preview.frameInspectionBounds();
      if (!bounds.width || !bounds.height || !frameLayout.parentElement) return;
      lockCamera();
      panel.setPicking(
        mode === "pixel"
          ? "Click a pixel in the frame. Esc cancels."
          : "Drag a rectangle in the frame. Esc cancels.",
      );
      const activePicker = pickStreetInspectionRegion(
        frameLayout.parentElement,
        bounds,
        mode,
        async (region) => {
          panel.setPicking("Checking which scene draws passed raster tests here…");
          const image = await preview.captureNextFrameInspectionImage(redraw).catch(() => null);
          if (picker !== activePicker) return;
          activePicker.freeze(image);
          const result = await preview.pickFrameInspectionRegion(region, redraw);
          if (picker !== activePicker) return;
          closePicker();
          if (!result) {
            panel.setStatus("Region inspection unavailable. Capture again and retry.");
            return;
          }
          panel.setRegionResults(
            result.ids,
            `${result.ids.length.toLocaleString()} scene draws passed here in draw order.` +
              (result.missing
                ? ` ${result.missing.toLocaleString()} captured draws changed or could not be replayed.`
                : ""),
          );
        },
        () => {
          closePicker();
          panel.setStatus("Region selection canceled.");
        },
      );
      picker = activePicker;
    },
    previewTexture: (id, layer, mip, aspect?: "color" | "alpha") =>
      preview.previewFrameTexture(id, layer, mip, aspect),
  });
  const viewportKeys = (event: KeyboardEvent) => {
    if (
      streetFrameHost.hidden ||
      picker ||
      !(event.target instanceof Node) ||
      !viewport.contains(event.target)
    )
      return;
    panel.keydown(event);
  };
  window.addEventListener("keydown", viewportKeys, true);
  streetFrameHost.replaceChildren(panel.element);
  streetFrameButton.hidden = false;
  const setOpen = (open: boolean) => {
    if (!open) closePicker();
    streetFrameHost.hidden = !open;
    streetFrameButton.setAttribute("aria-expanded", String(open));
    panel.element.open = open;
    if (open) fitFrame();
  };
  streetFrameButton.onclick = () => setOpen(streetFrameHost.hidden);
  panel.element.addEventListener("toggle", () => {
    if (!panel.element.open && !streetFrameHost.hidden) {
      setOpen(false);
      streetFrameButton.focus();
    }
  });
  return () => {
    mounted = false;
    closePicker();
    window.removeEventListener("keydown", viewportKeys, true);
    unlockCamera();
    resize.disconnect();
    frameLayout.style.removeProperty("--street-frame-scale");
    preview.clearFrameInspection();
    panel.dispose();
    streetFrameHost.replaceChildren();
    streetFrameHost.hidden = true;
    streetFrameButton.hidden = true;
    streetFrameButton.setAttribute("aria-expanded", "false");
    streetFrameButton.onclick = null;
  };
}
