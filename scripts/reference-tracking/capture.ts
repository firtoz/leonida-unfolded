import assert from "node:assert/strict";
import { readFile, readdir, writeFile, mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { streetWebgpuQualityStorageKey } from "../../src/app-storage-constants";
import {
  normalizeStreetWebgpuQuality,
  streetWebgpuQualityOptions,
} from "../../src/street-webgpu-quality";

const [profile, build, game, poses, output, expectedGpu] = Bun.argv.slice(2);
assert(
  profile && build && game && poses && output && expectedGpu,
  "Usage: bun capture.ts PROFILE BUILD GAME POSES OUTPUT EXPECTED_GPU",
);
const gameDirectory = await realpath(game);
const quality = Bun.env.REPLAY_WEBGPU_QUALITY
  ? normalizeStreetWebgpuQuality(JSON.parse(Bun.env.REPLAY_WEBGPU_QUALITY))
  : undefined;
const lighting = Bun.env.REPLAY_LIGHTING === "1";
const lightingInputs = Object.entries({
  "street-time": Bun.env.REPLAY_LIGHTING_MINUTE,
  "street-cloud-cover": Bun.env.REPLAY_CLOUD_PERCENT,
}).filter((entry): entry is [string, string] => entry[1] !== undefined);
assert(lighting || lightingInputs.length === 0, "Set REPLAY_LIGHTING=1 to configure lighting.");
for (const [, value] of lightingInputs) assert(/^\d+$/.test(value), "Expected an integer");
const rows: { id: string; time: number; pose: number[] }[] = JSON.parse(
  await readFile(poses, "utf8"),
);
assert(
  rows.length > 0 &&
    rows.every(
      (row) =>
        /^frame-[0-9]+$/.test(row.id) &&
        Number.isFinite(row.time) &&
        [6, 7].includes(row.pose.length) &&
        row.pose.every(Number.isFinite),
    ),
  "Expected numbered replay poses",
);
assert.equal(new Set(rows.map((row) => row.id)).size, rows.length, "Repeated frame IDs");
const first = rows[0].pose;
const [port, endpoint] = (await readFile(join(profile, "DevToolsActivePort"), "utf8"))
  .trim()
  .split("\n");
assert(/^\d+$/.test(port) && endpoint.startsWith("/devtools/browser/"));
const address = "ws://127.0.0.1:" + port + endpoint;
const socket = new WebSocket(address);
await new Promise<void>((resolve, reject) => {
  socket.addEventListener("open", () => resolve(), { once: true });
  socket.addEventListener("error", reject, { once: true });
});

const files = new Set(await readdir(build));
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const file = new URL(request.url).pathname.slice(1) || "index.html";
    if (!files.has(file)) return new Response("Not found", { status: 404 });
    const data = Bun.file(join(build, file));
    return new Response(data, {
      headers: { "Content-Type": data.type, "Cache-Control": "no-cache" },
    });
  },
});
const origin = server.url.origin;
const destination = new URL("/index.html?skipExploreControls=1&exploreRenderer=webgpu", origin);
await mkdir(output, { recursive: true });
let serial = 0,
  session = "",
  target = "";
const errors: string[] = [];
const pending = new Map<number, { resolve: (x: any) => void; reject: (x: Error) => void }>();
function call(method: string, params: object = {}, root = false): Promise<any> {
  const id = ++serial;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    socket.send(
      JSON.stringify({ id, method, params, ...(session && !root ? { sessionId: session } : {}) }),
    );
  });
}
socket.addEventListener("message", ({ data }) => {
  const event = JSON.parse(String(data));
  if (event.id) {
    const entry = pending.get(event.id);
    pending.delete(event.id);
    if (event.error) entry?.reject(new Error(event.error.message));
    else entry?.resolve(event.result);
    return;
  }
  if (event.sessionId !== session) return;
  if (event.method === "Runtime.exceptionThrown") {
    errors.push(
      event.params.exceptionDetails.exception?.description ?? event.params.exceptionDetails.text,
    );
  }
});
socket.addEventListener("close", () => {
  for (const request of pending.values()) request.reject(Error("Dedicated browser disconnected"));
  pending.clear();
});
async function evaluate<T>(expression: string) {
  const result = await call("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails)
    throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value as T;
}
async function wait(expression: string, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await evaluate(expression)) return;
    await Bun.sleep(200);
  }
  throw Error("Timed out: " + expression);
}
try {
  const { targetInfos } = await call("Target.getTargets", {}, true);
  const pages = targetInfos.filter((p: any) => p.type === "page");
  assert(
    pages.length === 1 && ["about:blank", "chrome://newtab/"].includes(pages[0].url),
    "Dedicated Brave should contain one blank tab",
  );
  ({ targetId: target } = await call("Target.createTarget", { url: "about:blank" }, true));
  ({ sessionId: session } = await call(
    "Target.attachToTarget",
    { targetId: target, flatten: true },
    true,
  ));
  await call("Page.enable");
  await call("Runtime.enable");
  const renderer = await evaluate<string>(`(()=>{
    const canvas=document.createElement("canvas");
    canvas.width=canvas.height=1;
    const gl=canvas.getContext("webgl2",{powerPreference:"high-performance"});
    const debug=gl?.getExtension("WEBGL_debug_renderer_info");
    const result=debug&&gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
    return result;
  })()`);
  assert(
    renderer &&
      renderer.toLowerCase().includes(expectedGpu.toLowerCase()) &&
      !/swiftshader|llvmpipe|software|lavapipe/i.test(renderer),
    `Expected hardware GPU ${expectedGpu}; reported ${renderer}`,
  );
  console.log("Verified hardware GPU", renderer);
  await call("Emulation.setDeviceMetricsOverride", {
    width: 1508,
    height: 790,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await call("Emulation.setFocusEmulationEnabled", { enabled: true });
  await call("Target.activateTarget", { targetId: target }, true);
  await call("Page.bringToFront");
  await call("Page.navigate", { url: destination.href });
  await wait(
    "document.readyState==='complete'&&typeof document.querySelector('#folder')?.onchange==='function'",
  );
  if (quality)
    await evaluate(
      `localStorage.setItem(${JSON.stringify(streetWebgpuQualityStorageKey)},${JSON.stringify(JSON.stringify(quality))});true`,
    );
  assert(
    await evaluate('typeof referenceReplayStreamState === "function"'),
    "Rebuild the replay viewer with the current build-replay.sh",
  );
  await evaluate(`(() => {
    window.referenceReplayAttach=v=>window.replayView=v;
    const request=navigator.gpu.requestAdapter.bind(navigator.gpu);
    navigator.gpu.requestAdapter=async (...args)=>{
      const gpu=await request(...args);
      if(gpu) window.replayAdapter={vendor:gpu.info.vendor,architecture:gpu.info.architecture,description:gpu.info.description,fallback:gpu.info.isFallbackAdapter};
      return gpu;
    };
    window.poseReplay=(pose)=>{
      const [x,y,z,heading,pitch,fov,roll=0]=pose;
      window.referenceReplayRoll=roll*Math.PI/180;
      if(!replayView.relocate([x,y,z],(90-heading)*Math.PI/180,pitch*Math.PI/180,fov))
        throw Error("Unable to replay pose");
    };
  })()`);
  const {
    result: { objectId },
  } = await call("Runtime.evaluate", { expression: "document.querySelector('#folder')" });
  await call("DOM.setFileInputFiles", { objectId, files: [gameDirectory] });
  await wait("!document.querySelector('#workspace').hidden", 80000);
  await evaluate(`document.querySelector("#map-explore-xyz").click();
    document.querySelector("#map-xyz").value=${JSON.stringify(first.slice(0, 6).join(", "))};
    document.querySelector("#map-destination-form").requestSubmit();true`);
  await wait("window.replayView?.world?.webgpuPreview?.ready && window.replayAdapter", 90000);
  const adapter = await evaluate<{
    vendor: string;
    architecture: string;
    description: string;
    fallback: boolean;
  }>("replayAdapter");
  assert(
    adapter.vendor &&
      !adapter.fallback &&
      !/swiftshader|llvmpipe|software|lavapipe/i.test(
        [adapter.vendor, adapter.architecture, adapter.description].join(" "),
      ),
    "WebGPU must use hardware",
  );
  if (/nvidia/i.test(renderer)) assert.match(adapter.vendor, /nvidia/i);
  console.log("WebGPU adapter", adapter);
  const lightingState = await evaluate(`(() => {
      const toggle = document.querySelector("#street-lighting");
      for (const [id, value] of ${JSON.stringify(lightingInputs)}) {
        const input = document.getElementById(id);
        input.value = value;
        if (input.valueAsNumber !== Number(value) || !input.validity.valid)
          throw Error("Unsupported value for " + id + ": " + value);
        input.dispatchEvent(new Event("input"));
      }
      if (${lighting} && toggle.getAttribute("aria-pressed") !== "true") toggle.click();
      return {
        enabled: toggle.getAttribute("aria-pressed") === "true",
        minute: document.querySelector("#street-time").valueAsNumber,
        cloudPercent: document.querySelector("#street-cloud-cover").valueAsNumber,
      };
    })()`);
  await evaluate(`replayView.flying=true;poseReplay(${JSON.stringify(first)});true`);
  await wait(
    "!replayView.world.loading && replayView.world.visibilityPlan && replayView.world.webgpuPreview.ready",
    120000,
  );
  const requireDirectionalAmbient =
    lighting && quality && streetWebgpuQualityOptions(quality).directionalAmbientOcclusion === true;
  await evaluate(`(() => {
    const gpu=replayView.world.webgpuPreview;
    window.validationErrors=[];
    window.replayAmbientSamples=[];
    gpu.device.addEventListener("uncapturederror",event=>validationErrors.push(event.error.message));
    const original=gpu.present;
    gpu.present=function(...args){
      const submitting=Boolean(this.pass&&this.encoder);
      const result=original.apply(this,args);
      if(submitting&&window.pendingReplayCapture&&!replayView.world.loading&&replayView.world.visibilityPlan){
        const ambientApplied=gpu.directionalAmbientApplied;
        if(${Boolean(requireDirectionalAmbient)}&&!ambientApplied){
          replayView.redraw();
          return result;
        }
        const resolve=window.pendingReplayCapture;
        window.pendingReplayCapture=undefined;
        replayAmbientSamples.push(ambientApplied);
        resolve(this.canvas);
      }
      return result;
    };
    window.grabReplay=async (pose,format="image/jpeg")=>{
      const canvas=await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{window.pendingReplayCapture=undefined;reject(Error("No painted WebGPU frame"));},20000);
        window.pendingReplayCapture=canvas=>{
          clearTimeout(timer);
          const actual=replayView.destination();
          const headingError=Math.abs(((actual.heading-pose[3]+540)%360)-180);
          if(Math.hypot(...actual.position.map((x,i)=>x-pose[i]))>.002||
            headingError>.002||Math.abs(actual.pitch-pose[4])>.002||Math.abs(actual.fov-pose[5])>.002)
            reject(Error("Rendered pose differs from source frame"));
          else resolve(canvas);
        };
        replayView.redraw();
      });
      if(canvas.width!==1280||canvas.height!==720) throw Error("Unexpected capture viewport");
      const encoded=await new Promise((resolve,reject)=>canvas.toBlob(async blob=>{
        if(!blob){reject(Error("No WebGPU capture pixels"));return;}
        try{resolve(new Uint8Array(await blob.arrayBuffer()).toBase64());}catch(error){reject(error);}
      },format,.96));
      return encoded;
    };
  })()`);
  const diagnostics = () =>
    evaluate<{
      status: string;
      pose: unknown;
      loading: boolean;
      error: string[];
      stopped: boolean;
    }>(`({status:document.querySelector("#street-status").textContent,
    pose:replayView.destination(), loading:replayView.world.loading, error:validationErrors,
    stopped:document.querySelector("#street-webgpu-failure")?.hidden===false})`);
  const settleMilliseconds = Number(Bun.env.REPLAY_SETTLE_MS ?? 1500);
  const streamTimeout = Number(Bun.env.REPLAY_STREAM_TIMEOUT_MS ?? 120_000);
  assert(Number.isFinite(settleMilliseconds) && settleMilliseconds >= 0);
  assert(Number.isFinite(streamTimeout) && streamTimeout > settleMilliseconds);
  const readStreamState = () =>
    evaluate<{ world: boolean; vegetation: number | null; nearbyTextures: number }>(
      `({
        world: !replayView.world.loading && !!replayView.world.visibilityPlan &&
          replayView.world.webgpuPreview.ready,
        ...referenceReplayStreamState(),
      })`,
    );
  const settled: { id: string; milliseconds: number }[] = [];
  for (const row of rows) {
    await evaluate(`poseReplay(${JSON.stringify(row.pose)});
      new Promise(resolve=>requestAnimationFrame(()=>resolve(true)))`);
    const started = performance.now();
    let idleSince: number | undefined;
    while (true) {
      const state = await readStreamState();
      const now = performance.now();
      const idle = state.world && state.vegetation === null && state.nearbyTextures === 0;
      idleSince = idle ? (idleSince ?? now) : undefined;
      if (idleSince !== undefined && now - idleSince >= settleMilliseconds) {
        settled.push({ id: row.id, milliseconds: Math.round(now - started) });
        break;
      }
      if (now - started >= streamTimeout) {
        await writeFile(
          join(output, "settling-timeout.json"),
          JSON.stringify({ frame: row.id, time: row.time, state, settled }, null, 2),
          { flag: "wx" },
        );
        throw Error(
          `Timed out waiting for settled Explore streams at ${row.id}: ${JSON.stringify(state)}`,
        );
      }
      await Bun.sleep(200);
    }
    const jpeg = await evaluate<string>(`grabReplay(${JSON.stringify(row.pose)})`);
    await writeFile(join(output, `${row.id}.jpg`), Buffer.from(jpeg, "base64"), { flag: "wx" });
  }
  const result = await diagnostics();
  const directionalAmbientApplied = await evaluate<boolean[]>("replayAmbientSamples");
  assert.equal(directionalAmbientApplied.length, rows.length);
  await writeFile(
    join(output, "verification.json"),
    JSON.stringify(
      {
        renderer,
        adapter,
        quality,
        lighting: lightingState,
        settled: settled.map((row, index) => ({
          ...row,
          directionalAmbientApplied: directionalAmbientApplied[index],
        })),
        result,
        errors,
      },
      null,
      2,
    ),
    { flag: "wx" },
  );
  assert.deepEqual(result.error, []);
  assert.deepEqual(errors, []);
  assert.equal(result.loading, false, "Replay ended while the scene was loading");
  assert.equal(result.stopped, false);
} finally {
  if (target) {
    await call("Storage.clearDataForOrigin", { origin, storageTypes: "all" }).catch((error) =>
      console.warn("Origin cleanup", String(error)),
    );
    await call("Target.closeTarget", { targetId: target }, true).catch(() => {});
    await Bun.sleep(500);
    const { targetInfos } = await call("Target.getTargets", {}, true).catch(() => ({
      targetInfos: [],
    }));
    console.log(
      "Remaining pages",
      targetInfos.filter((p: any) => p.type === "page").map((p: any) => p.url),
    );
  }
  socket.close();
  server.stop(true);
}
