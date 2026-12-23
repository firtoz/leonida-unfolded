// Only Vite needs indirection. Recorded draws can keep their stable handles.
export const livePipelines = import.meta.hot
  ? new WeakMap<GPURenderPipeline, GPURenderPipeline>()
  : undefined;

export function livePipeline(pipeline: GPURenderPipeline) {
  return livePipelines?.get(pipeline) ?? pipeline;
}
