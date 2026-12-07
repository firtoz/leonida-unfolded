import assert from "node:assert/strict";
import { readFile, readdir, writeFile, mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { streetWebgpuQualityStorageKey } from "../../src/viewer/app-storage-constants";
import {
  normalizeStreetWebgpuQuality,
  streetWebgpuQualityOptions,
} from "../../src/explore/webgpu/street-webgpu-quality";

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
const spatialSampleCount = Number(Bun.env.REPLAY_SPATIAL_SAMPLES ?? "1");
assert(
  spatialSampleCount === 1 || spatialSampleCount === 4,
  "REPLAY_SPATIAL_SAMPLES expects 1 or 4",
);
const spatialOffsets = [
  [-0.25, -0.25],
  [0.25, -0.25],
  [-0.25, 0.25],
  [0.25, 0.25],
] as const;
const focusRectangle = Bun.env.REPLAY_FOCUS_RECT?.split(",").map((value) =>
  value.trim() ? Number(value) : NaN,
);
const isolateFocus = Bun.env.REPLAY_FOCUS_ISOLATE === "1";
const omitWater = Bun.env.REPLAY_OMIT_WATER === "1";
const focusPaddingInput = Bun.env.REPLAY_FOCUS_PADDING_PX;
const focusPadding = focusPaddingInput === undefined ? undefined : Number(focusPaddingInput);
assert(
  focusPadding === undefined ||
    (focusRectangle &&
      focusPaddingInput?.trim() &&
      Number.isSafeInteger(focusPadding) &&
      focusPadding >= 0 &&
      focusPadding <= 1280),
  "REPLAY_FOCUS_PADDING_PX expects an integer from 0 to 1280 and a focus rectangle",
);
if (focusRectangle) {
  const [x, y, width, height] = focusRectangle;
  assert(
    focusRectangle.length === 4 &&
      focusRectangle.every(Number.isSafeInteger) &&
      x >= 0 &&
      y >= 0 &&
      width > 0 &&
      height > 0 &&
      x + width <= 1280 &&
      y + height <= 720,
    "REPLAY_FOCUS_RECT expects x,y,width,height within the 1280×720 replay",
  );
}
assert(!isolateFocus || focusRectangle, "Set REPLAY_FOCUS_RECT before enabling isolation");
const focusDraws: { id: string; first: number; route?: "static-layers" }[] = Bun.env
  .REPLAY_FOCUS_DRAWS
  ? JSON.parse(Bun.env.REPLAY_FOCUS_DRAWS)
  : [];
assert(
  Array.isArray(focusDraws) &&
    focusDraws.every(
      (draw) =>
        draw &&
        typeof draw.id === "string" &&
        draw.id.length &&
        Number.isSafeInteger(draw.first) &&
        draw.first >= 0 &&
        (draw.route === undefined || draw.route === "static-layers"),
    ) &&
    (focusDraws.length === 0 || focusRectangle),
  'REPLAY_FOCUS_DRAWS expects {id, first, route?: "static-layers"} records and a focus rectangle',
);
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
    window.referenceReplayFocus = ${JSON.stringify(focusRectangle ?? null)};
    window.referenceReplayFocusPadding = ${JSON.stringify(focusPadding ?? null)};
    window.referenceReplayIsolateFocus = ${isolateFocus};
    window.referenceReplayOmitWater = ${omitWater};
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
  const rendererReady = "replayView.world.visibilityPlan && replayView.world.webgpuPreview.ready";
  await wait(
    focusRectangle ? rendererReady : "!replayView.world.loading && " + rendererReady,
    120000,
  );
  const requestedQuality = quality && streetWebgpuQualityOptions(quality);
  const requireDirectionalAmbient =
    lighting && requestedQuality?.directionalAmbientOcclusion === true;
  const requireDirectFoliageRays = lighting && requestedQuality?.directFoliageRayShadows === true;
  if (requireDirectFoliageRays)
    assert(
      await evaluate<boolean>("replayView.world.webgpuPreview.supportsDirectFoliageRays === true"),
      "The selected WebGPU adapter does not support direct foliage ray shadows",
    );
  await evaluate(`(() => {
    const gpu=replayView.world.webgpuPreview;
    const spatialOffsets=${JSON.stringify(spatialSampleCount === 4 ? spatialOffsets : [])};
    window.validationErrors=[];
    window.replayAmbientSamples=[];
    gpu.device.addEventListener("uncapturederror",event=>validationErrors.push(event.error.message));
    const focus=window.referenceReplayFocus;
    const required=${JSON.stringify(focusDraws)};
    const drawKey=({id,first,route})=>JSON.stringify([id,first,route??null]);
    const requirements=required.map(draw=>({draw,key:drawKey(draw)}));
    let submittedDraws=new Set();
    let lastDraws=new Set();
    const missingDraws=()=>requirements.filter(({key})=>!lastDraws.has(key)).map(({draw})=>draw);
    const trackDraw=(method,route)=>{
      const byMesh=new Map();
      for(const {draw,key} of requirements){
        if(draw.route!==route)continue;
        let byIndex=byMesh.get(draw.id);
        if(!byIndex)byMesh.set(draw.id,byIndex=new Map());
        byIndex.set(draw.first,key);
      }
      if(!byMesh.size)return;
      const draw=gpu[method];
      gpu[method]=function(mesh,first,...args){
        const result=draw.call(this,mesh,first,...args);
        if(result){
          const key=byMesh.get(mesh.id)?.get(first);
          if(key)submittedDraws.add(key);
        }
        return result;
      };
    };
    trackDraw("draw");
    trackDraw("drawStaticLayers","static-layers");
    const original=gpu.present;
    gpu.present=function(...args){
      const submitting=Boolean(this.pass&&this.encoder);
      const result=original.apply(this,args);
      if(submitting&&required.length){
        lastDraws=submittedDraws;
        submittedDraws=new Set();
      }
      if(submitting&&window.pendingReplayCapture&&(focus||!replayView.world.loading)&&replayView.world.visibilityPlan){
        const ambientApplied=gpu.directionalAmbientApplied;
        const directFoliageRayApplied=gpu.foliageRaySampleApplied===true;
        if((${requireDirectionalAmbient}&&!ambientApplied)||
           (${requireDirectFoliageRays}&&!directFoliageRayApplied)||
           (window.pendingReplayRequiresDraws&&missingDraws().length)){
          replayView.redraw();
          return result;
        }
        const resolve=window.pendingReplayCapture;
        window.pendingReplayCapture=undefined;
        replayAmbientSamples.push(ambientApplied);
        // Sample the renderer before image encoding yields to a later frame.
        window.replayDirectFoliageRayApplied=directFoliageRayApplied;
        window.replayFocusedDrawsMissing=missingDraws();
        resolve(this.canvas);
      }
      return result;
    };
    const replayCanvas=async(pose,requireDraws=false)=>{
      const canvas=await new Promise((resolve,reject)=>{
        window.pendingReplayRequiresDraws=requireDraws;
        const timer=setTimeout(()=>{
          window.pendingReplayCapture=undefined;
          reject(Error("No matching painted WebGPU frame. Missing draws: "+JSON.stringify(missingDraws())));
        },20000);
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
      return canvas;
    };
    const spatialReplay=async(pose)=>{
      if(!spatialOffsets.length) return replayCanvas(pose,true);
      const canvas=document.createElement("canvas");
      canvas.width=gpu.canvas.width;
      canvas.height=gpu.canvas.height;
      const context=canvas.getContext("2d",{willReadFrequently:true});
      const result=context.createImageData(canvas.width,canvas.height);
      const sums=new Float32Array(result.data.length);
      const linear=Array.from({length:256},(_,byte)=>{
        const value=byte/255;
        return value<=.04045?value/12.92:((value+.055)/1.055)**2.4;
      });
      const queue=gpu.device.queue;
      const write=queue.writeBuffer;
      const ambientStart=replayAmbientSamples.length;
      let shiftX,shiftY,shiftApplied;
      queue.writeBuffer=function(buffer,offset,data,...rest){
        if(buffer===gpu.camera&&offset===0&&data===gpu.frameUniform){
          const shifted=data.slice();
          // NDC offsets add a multiple of clip.w to the X and Y rows.
          for(let column=0;column<16;column+=4){
            shifted[column]+=shiftX*shifted[column+3];
            shifted[column+1]+=shiftY*shifted[column+3];
          }
          shiftApplied=true;
          return write.call(this,buffer,offset,shifted,...rest);
        }
        return write.call(this,buffer,offset,data,...rest);
      };
      try{
        for(const [x,y] of spatialOffsets){
          shiftX=2*x/canvas.width;
          shiftY=-2*y/canvas.height;
          shiftApplied=false;
          const sample=await replayCanvas(pose,true);
          if(!shiftApplied) throw Error("The spatial sample did not upload its projection");
          context.drawImage(sample,0,0);
          const bytes=context.getImageData(0,0,canvas.width,canvas.height).data;
          for(let i=0;i<bytes.length;i+=4){
            for(let channel=0;channel<3;channel++) sums[i+channel]+=linear[bytes[i+channel]];
          }
        }
      } finally {
        queue.writeBuffer=write;
      }
      const ambient=replayAmbientSamples.splice(ambientStart);
      replayAmbientSamples.push(ambient.length===spatialOffsets.length&&ambient.every(Boolean));
      for(let i=0;i<result.data.length;i+=4){
        for(let channel=0;channel<3;channel++){
          const value=sums[i+channel]/spatialOffsets.length;
          result.data[i+channel]=255*(value<=.0031308?12.92*value:1.055*value**(1/2.4)-.055);
        }
        result.data[i+3]=255;
      }
      context.putImageData(result,0,0);
      return canvas;
    };
    if(focus){
      const [x,y,width,height]=focus;
      const crop=document.createElement("canvas");
      crop.width=width;
      crop.height=height;
      const context=crop.getContext("2d",{willReadFrequently:true});
      let previous;
      window.resetReplayFocus=()=>{previous=undefined;};
      window.sampleReplayFocus=async(pose)=>{
        const canvas=await replayCanvas(pose);
        replayAmbientSamples.pop();
        const missing=window.replayFocusedDrawsMissing;
        const rendered=missing.length===0;
        context.drawImage(canvas,x,y,width,height,0,0,width,height);
        const pixels=context.getImageData(0,0,width,height).data;
        let changed=0, varied=false;
        for(let i=0;i<pixels.length;i+=4){
          varied ||= Math.abs(pixels[i]-pixels[0])>4 ||
            Math.abs(pixels[i+1]-pixels[1])>4 || Math.abs(pixels[i+2]-pixels[2])>4;
          if(previous&&(Math.abs(pixels[i]-previous[i])>2 ||
            Math.abs(pixels[i+1]-previous[i+1])>2 || Math.abs(pixels[i+2]-previous[i+2])>2))changed++;
        }
        const stable=Boolean(previous)&&varied&&rendered&&changed/(width*height)<=.001;
        previous=rendered&&varied?pixels:undefined;
        return {stable,rendered,missingDraws:missing,varied,changed,loading:replayView.world.loading,...referenceReplayStreamState()};
      };
    }
    window.grabReplay=async (pose,format="image/jpeg")=>{
      const canvas=await spatialReplay(pose);
      if(focus){
        window.replayFocusCaptureState={
          rendered:window.replayFocusedDrawsMissing.length===0,
          loading:replayView.world.loading,
          ...referenceReplayStreamState(),
        };
      }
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
  type FocusState = {
    stable: boolean;
    rendered: boolean;
    missingDraws: typeof focusDraws;
    varied: boolean;
    changed: number;
    loading: boolean;
    vegetation: number | null;
    nearbyTextures: number;
  };
  type FocusCaptureState = Pick<
    FocusState,
    "rendered" | "loading" | "vegetation" | "nearbyTextures"
  >;
  const settled: {
    id: string;
    milliseconds: number;
    directFoliageRayApplied?: boolean;
    focusState?: FocusState;
    focusCapture?: FocusCaptureState;
  }[] = [];
  for (const row of rows) {
    await evaluate(`poseReplay(${JSON.stringify(row.pose)});
      new Promise(resolve=>requestAnimationFrame(()=>resolve(true)))`);
    const started = performance.now();
    let idleSince: number | undefined;
    if (focusRectangle) await evaluate("resetReplayFocus()");
    while (true) {
      const state = focusRectangle
        ? await evaluate<FocusState>(`sampleReplayFocus(${JSON.stringify(row.pose)})`)
        : await readStreamState();
      const now = performance.now();
      const idle =
        "stable" in state
          ? state.stable
          : state.world && state.vegetation === null && state.nearbyTextures === 0;
      idleSince = idle ? (idleSince ?? now) : undefined;
      if (idleSince !== undefined && now - idleSince >= settleMilliseconds) {
        settled.push({
          id: row.id,
          milliseconds: Math.round(now - started),
          ...("stable" in state && { focusState: state }),
        });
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
    if (requireDirectFoliageRays) {
      const applied = await evaluate<boolean>("replayDirectFoliageRayApplied");
      assert(applied, "Direct foliage ray shadows were absent from the captured frame");
      settled.at(-1)!.directFoliageRayApplied = applied;
    }
    if (focusRectangle) {
      const focusCapture = await evaluate<FocusCaptureState>("replayFocusCaptureState");
      assert(focusCapture.rendered, "A required draw was absent from the final focused frame");
      settled.at(-1)!.focusCapture = focusCapture;
    }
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
        ...(omitWater && { omitWater }),
        ...(focusRectangle && {
          focus: {
            rectangle: focusRectangle,
            paddingPixels: focusPadding,
            isolate: isolateFocus,
            requiredDraws: focusDraws,
          },
        }),
        quality,
        lighting: lightingState,
        ...(spatialSampleCount === 4 && {
          spatialSamples: { offsetsPixels: spatialOffsets, accumulation: "linear-srgb" },
        }),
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
  if (!focusRectangle)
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
