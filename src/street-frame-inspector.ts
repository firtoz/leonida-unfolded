export type StreetInspectionView = {
  mode: "normal" | "isolated" | "through";
  draw?: number;
  color: "none" | "draw" | "material" | "mesh" | "pass";
};

type InspectionMesh = { id: string; kind: string; modelName?: string; instances?: object };

type InspectionDraw = {
  id: number;
  pass: string;
  command: string;
  mesh: string;
  material: string;
  indices?: number;
  vertices?: number;
  instances: number;
  instanced: boolean;
  first: number;
  firstInstance: number;
  baseVertex: number;
  textures: string[];
  selectable: boolean;
  state: string;
};

type InspectionTexture = {
  id: string;
  label: string;
  width: number;
  height: number;
  layers: number;
  mips: number;
  format: string;
};

export type StreetInspectionFrame = { draws: InspectionDraw[]; omitted: number };
const maximumDraws = 60000;
const normalView: StreetInspectionView = { mode: "normal", color: "none" };
const tintFloor = 0.23;

export function streetInspectionColor(key: string): [number, number, number] {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  const hue = ((hash >>> 0) % 360) / 60;
  const secondary = 1 - Math.abs((hue % 2) - 1);
  const colors: [number, number, number][] = [
    [1, secondary, 0],
    [secondary, 1, 0],
    [0, 1, secondary],
    [0, secondary, 1],
    [secondary, 0, 1],
    [1, 0, secondary],
  ];
  const [r, g, b] = colors[Math.floor(hue)];
  return [r, g, b].map((value) => tintFloor + value * (1 - tintFloor)) as [number, number, number];
}

function proxy<T extends object>(target: T, methods: Partial<T>): T {
  const cached = new Map<PropertyKey, unknown>();
  return new Proxy(target, {
    get(real, key) {
      if (key in methods && Object.hasOwn(methods, key)) return Reflect.get(methods, key);
      if (!cached.has(key)) {
        const value = Reflect.get(real, key);
        cached.set(key, typeof value === "function" ? value.bind(real) : value);
      }
      return cached.get(key);
    },
    set(real, key, value) {
      return Reflect.set(real, key, value);
    },
  });
}

export class StreetFrameInspector {
  private view = normalView;
  private onUnavailable?: () => void;
  private selectedDrawSeen = false;
  private listener?: (frame: StreetInspectionFrame, textures: InspectionTexture[]) => void;
  private frame?: StreetInspectionFrame;
  private cursor = 0;
  private readonly occurrences = new Map<string, number>();
  private readonly capturedIds = new Map<string, number>();
  private readonly sceneIds = new Set<number>();
  private readonly identities = new WeakMap<object, number>();
  private nextIdentity = 1;
  private geometry = new WeakMap<GPUBuffer, InspectionMesh>();
  private readonly tints = new WeakMap<GPURenderPipeline, GPURenderPipeline>();
  private readonly liveTextures = new Map<string, { texture: GPUTexture; label: string }>();
  private drawTextures: string[] = [];
  private drawMesh?: InspectionMesh;
  private drawMaterial?: string;
  private drawRevision?: number;

  constructor(
    private readonly device: GPUDevice,
    private readonly descriptor: (
      pipeline: GPURenderPipeline,
    ) => GPURenderPipelineDescriptor | undefined,
  ) {}

  get active() {
    return Boolean(this.listener || this.view.mode !== "normal" || this.view.color !== "none");
  }

  get capturing() {
    return this.listener !== undefined;
  }

  get filtersScene() {
    return (
      this.view.mode !== "normal" &&
      this.view.draw !== undefined &&
      this.sceneIds.has(this.view.draw)
    );
  }

  capture(listener: (frame: StreetInspectionFrame, textures: InspectionTexture[]) => void) {
    this.liveTextures.clear();
    this.capturedIds.clear();
    this.sceneIds.clear();
    this.listener = listener;
  }

  setView(view: StreetInspectionView, onUnavailable?: () => void) {
    this.view = view;
    this.onUnavailable = onUnavailable;
  }

  clear() {
    this.listener = undefined;
    this.frame = undefined;
    this.liveTextures.clear();
    this.capturedIds.clear();
    this.sceneIds.clear();
    this.view = normalView;
    this.onUnavailable = undefined;
  }

  source(id: string) {
    return this.liveTextures.get(id)?.texture;
  }

  begin() {
    this.cursor = 0;
    this.occurrences.clear();
    this.selectedDrawSeen = false;
    this.geometry = new WeakMap();
    this.frame = this.listener ? { draws: [], omitted: 0 } : undefined;
  }

  finish() {
    const listener = this.listener;
    const frame = this.frame;
    this.endDraw();
    if (!frame || !listener) {
      if (this.onUnavailable && this.filtersScene && !this.selectedDrawSeen) {
        const notify = this.onUnavailable;
        this.setView({ mode: "normal", color: this.view.color });
        queueMicrotask(notify);
      }
      return;
    }
    const textures = [...this.liveTextures].map(([id, { texture, label }]) => ({
      id,
      label,
      width: texture.width,
      height: texture.height,
      layers: texture.depthOrArrayLayers,
      mips: texture.mipLevelCount,
      format: texture.format,
    }));
    this.listener = undefined;
    this.frame = undefined;
    queueMicrotask(() => listener(frame, textures));
  }

  registerMesh(buffer: GPUBuffer, mesh: InspectionMesh) {
    this.geometry.set(buffer, mesh);
  }

  removeTexture(texture: GPUTexture) {
    const id = this.identities.get(texture);
    if (id !== undefined) this.liveTextures.delete(`Texture ${id}`);
  }

  registerTexture(texture: GPUTexture, name?: string) {
    const id = `Texture ${this.identity(texture)}`;
    if (this.capturing && (!this.liveTextures.has(id) || name))
      this.liveTextures.set(id, { texture, label: name || texture.label || id });
    return id;
  }

  describe(
    mesh: InspectionMesh,
    material: string,
    textures: readonly (GPUTexture | undefined)[],
    revision?: number,
  ) {
    this.drawMesh = mesh;
    this.drawMaterial = material;
    this.drawRevision = revision;
    this.drawTextures = textures
      .filter((texture) => texture !== undefined)
      .map((texture) => this.registerTexture(texture));
  }

  endDraw() {
    this.drawTextures = [];
    this.drawMesh = undefined;
    this.drawMaterial = undefined;
    this.drawRevision = undefined;
  }

  private identity(resource: object | null | undefined) {
    if (!resource) return 0;
    let id = this.identities.get(resource);
    if (id === undefined) this.identities.set(resource, (id = this.nextIdentity++));
    return id;
  }

  wrap(encoder: GPUCommandEncoder) {
    let passes = 0;
    return proxy(encoder, {
      beginRenderPass: (descriptor) => {
        const pass = encoder.beginRenderPass(descriptor);
        const sequence = ++passes;
        const role = descriptor.label || "Auxiliary render";
        const label = `${role} · ${sequence}`;
        return this.wrapPass(pass, role, label);
      },
    });
  }

  private tint(pipeline: GPURenderPipeline) {
    const existing = this.tints.get(pipeline);
    if (existing) return existing;
    const original = this.descriptor(pipeline);
    const fragment = original?.fragment;
    if (!original || original.layout === "auto" || !fragment) return;
    const targets = Array.from(fragment.targets);
    const target = targets[0];
    if (!target || target.blend || targets.length !== 1) return;
    targets[0] = {
      ...target,
      blend: {
        color: { srcFactor: "constant", dstFactor: "zero" },
        alpha: { srcFactor: "one", dstFactor: "zero" },
      },
    };
    const tinted = this.device.createRenderPipeline({
      ...original,
      label: "Frame inspection tint",
      fragment: { ...fragment, targets },
    });
    this.tints.set(pipeline, tinted);
    return tinted;
  }

  private wrapPass(pass: GPURenderPassEncoder, role: string, label: string) {
    const selectable = role.startsWith("Scene ·");
    let pipeline: GPURenderPipeline | undefined;
    let boundPipeline: GPURenderPipeline | undefined;
    let index: GPUBuffer | undefined;
    let indexBinding = "";
    let stencil = 0;
    let viewport = "";
    let scissor = "";
    let blend = "";
    const vertices: string[] = [];
    const bindings: string[] = [];

    const record = (
      command: string,
      count: number,
      instances: number,
      first: number,
      baseVertex: number,
      firstInstance: number,
      indexed: boolean,
      invoke: () => void,
    ): undefined => {
      const id = ++this.cursor;
      const mesh = this.drawMesh ?? (indexed && index ? this.geometry.get(index) : undefined);
      const meshLabel = mesh
        ? [mesh.modelName || mesh.kind, mesh.id].join(" · ")
        : indexed && index
          ? `Index buffer ${this.identity(index)}`
          : "Fullscreen / procedural";
      const descriptor = pipeline && this.descriptor(pipeline);
      const pipelineName =
        pipeline?.label ||
        descriptor?.fragment?.entryPoint ||
        descriptor?.vertex.entryPoint ||
        `Pipeline ${this.identity(pipeline)}`;
      const textures = this.drawTextures;
      const material = [this.drawMaterial || pipelineName, ...textures].join(" · ");

      const state = JSON.stringify([
        this.identity(pipeline),
        bindings,
        vertices,
        indexBinding,
        stencil,
        viewport,
        scissor,
        blend,
      ]);
      let capturedId: number | undefined;
      if (selectable) {
        // Match the same GPU submission rather than relying on live ordinals. A cached
        // shadow or a newly streamed draw can change the absolute order after capture.
        const signature = JSON.stringify([
          role,
          meshLabel,
          material,
          command,
          state,
          count,
          instances,
          first,
          firstInstance,
          baseVertex,
          this.drawRevision,
        ]);
        const occurrence = (this.occurrences.get(signature) ?? 0) + 1;
        this.occurrences.set(signature, occurrence);
        const key = signature + "/" + occurrence;
        if (this.frame && this.frame.draws.length < maximumDraws) {
          this.capturedIds.set(key, id);
          this.sceneIds.add(id);
        }
        capturedId = this.capturedIds.get(key);
      }
      if (this.frame) {
        if (this.frame.draws.length === maximumDraws) this.frame.omitted++;
        else
          this.frame.draws.push({
            id,
            pass: label,
            command,
            mesh: meshLabel,
            material,
            indices: indexed ? count : undefined,
            vertices: indexed ? undefined : count,
            instances,
            instanced: Boolean(mesh?.instances) || instances > 1,
            first,
            firstInstance,
            baseVertex,
            textures,
            selectable,
            state,
          });
      }

      const { view } = this;
      if (!this.frame && this.filtersScene) {
        if (capturedId === view.draw) this.selectedDrawSeen = true;
        // These overlays can contain a cached mask derived from the full frame.
        if (role === "Setup · Contact shadow composite" || role === "Setup · Local foliage shadows")
          return;
        if (
          selectable &&
          ((view.mode === "isolated" && capturedId !== view.draw) ||
            (view.mode === "through" && (capturedId === undefined || capturedId > view.draw!)))
        )
          return;
      }
      let desired = pipeline;
      if (selectable && pipeline && view.color !== "none") {
        const tinted = this.tint(pipeline);
        if (tinted) {
          const key =
            view.color === "draw"
              ? String(capturedId ?? id)
              : view.color === "material"
                ? material
                : view.color === "mesh"
                  ? meshLabel
                  : label;
          const [r, g, b] = streetInspectionColor(key);
          pass.setBlendConstant([r, g, b, 1]);
          desired = tinted;
        }
      }
      if (desired && desired !== boundPipeline) pass.setPipeline((boundPipeline = desired));
      invoke();
      return undefined;
    };

    return proxy(pass, {
      setPipeline: (value) => {
        pipeline = boundPipeline = value;
        pass.setPipeline(value);
      },
      setBindGroup: (
        slot: GPUIndex32,
        group: GPUBindGroup | null,
        offsets?: Iterable<GPUBufferDynamicOffset> | Uint32Array,
        start?: GPUSize64,
        length?: GPUSize32,
      ) => {
        const used =
          offsets === undefined
            ? []
            : start === undefined
              ? Array.from(offsets)
              : Array.from((offsets as Uint32Array).subarray(start, start + length!));
        bindings[slot] = `${this.identity(group)}:${used.join(",")}`;
        if (start === undefined) pass.setBindGroup(slot, group, used);
        else pass.setBindGroup(slot, group, offsets as Uint32Array, start, length!);
      },
      setVertexBuffer: (slot, buffer, offset, size) => {
        vertices[slot] = `${this.identity(buffer)}:${offset ?? 0}:${size ?? ""}`;
        pass.setVertexBuffer(slot, buffer, offset, size);
      },
      setIndexBuffer: (buffer, format, offset, size) => {
        index = buffer;
        indexBinding = `${this.identity(index)}:${format}:${offset ?? 0}:${size ?? ""}`;
        pass.setIndexBuffer(buffer, format, offset, size);
      },
      setViewport: (...values) => {
        viewport = values.join(":");
        pass.setViewport(...values);
      },
      setScissorRect: (...values) => {
        scissor = values.join(":");
        pass.setScissorRect(...values);
      },
      setBlendConstant: (value) => {
        blend = JSON.stringify(value);
        pass.setBlendConstant(value);
      },
      setStencilReference: (reference) => {
        stencil = reference;
        pass.setStencilReference(reference);
      },
      draw: (count, instances = 1, first = 0, firstInstance = 0) =>
        record("draw", count, instances, first, 0, firstInstance, false, () =>
          pass.draw(count, instances, first, firstInstance),
        ),
      drawIndexed: (count, instances = 1, first = 0, baseVertex = 0, firstInstance = 0) =>
        record("drawIndexed", count, instances, first, baseVertex, firstInstance, true, () =>
          pass.drawIndexed(count, instances, first, baseVertex, firstInstance),
        ),
      drawIndirect: (buffer, offset) =>
        record("drawIndirect", 0, 0, offset, 0, 0, false, () => pass.drawIndirect(buffer, offset)),
      drawIndexedIndirect: (buffer, offset) =>
        record("drawIndexedIndirect", 0, 0, offset, 0, 0, true, () =>
          pass.drawIndexedIndirect(buffer, offset),
        ),
    });
  }
}
