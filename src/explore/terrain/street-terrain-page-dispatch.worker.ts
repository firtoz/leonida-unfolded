import { reportStoppedExploreWorker } from "../inspection/street-worker-tracing";
import {
  openStreetPipelineTrace,
  streetPipelineClock,
  type StreetPipelineConnection,
} from "../inspection/street-pipeline-trace";
import type { ArchiveReadWorkerRequest } from "../streaming/street-archive-reader";
import { isolatedCenterTerrainPage } from "../streaming/street-streaming-constants";
import type {
  TerrainPageWorkerRequest,
  TerrainPageWorkerResult,
} from "./street-terrain-pages.disk.worker";
import type { Event, Request } from "../../viewer/protocol";
import { rpf9ExecutableName } from "../../archives/rpf9-prepare";

export function createTerrainPageDispatch(
  send: (event: Event, transfer?: Transferable[]) => void,
  currentInputs: () => { files: Record<string, File>; cache: boolean },
  pipelineTrace?: StreetPipelineConnection,
  shadeHelper?: boolean,
  trace?: ReturnType<typeof openStreetPipelineTrace>,
) {
  type TerrainPageLane = {
    worker?: Worker;
    unavailable?: boolean;
    pending: Map<number, () => void>;
    connection?: number;
    fail?: () => void;
  };
  const terrainPages: TerrainPageLane = { pending: new Map() };
  const centerTerrainPages: TerrainPageLane = { pending: new Map() };
  let terrainPageTicket = 0;
  let terrainPageOrder: readonly string[] | undefined;

  let archiveReadWorker: Worker | undefined;
  let archiveReadsUnavailable = false;
  let archiveReadConnection = 0;

  function connectArchiveReads(lane: TerrainPageLane): [MessagePort, MessagePort] | undefined {
    if (archiveReadsUnavailable) return;
    if (!archiveReadWorker) {
      const worker = new Worker(new URL("./street-archive-read-worker.js", import.meta.url), {
        type: "module",
      });
      const fail = () => {
        if (archiveReadWorker !== worker) return;
        worker.terminate();
        archiveReadWorker = undefined;
        archiveReadsUnavailable = true;
        for (const activeLane of [terrainPages, centerTerrainPages]) {
          if (activeLane.connection !== undefined) activeLane.fail?.();
        }
      };
      worker.onerror = fail;
      worker.onmessageerror = fail;
      worker.onmessage = ({ data }: MessageEvent<{ kind: "failed" }>) => {
        if (data.kind === "failed") fail();
      };
      archiveReadWorker = worker;
      try {
        worker.postMessage({
          kind: "open",
          files: currentInputs().files,
          pipelineTrace,
        } satisfies ArchiveReadWorkerRequest);
      } catch (error) {
        fail();
        throw error;
      }
    }
    const page = new MessageChannel(),
      decoder = new MessageChannel();
    const ports = [page.port2, decoder.port2];
    const connection = ++archiveReadConnection;
    archiveReadWorker.postMessage(
      {
        kind: "connect",
        connection,
        foreground: lane === centerTerrainPages,
        ports,
      } satisfies ArchiveReadWorkerRequest,
      ports,
    );
    lane.connection = connection;
    return [page.port1, decoder.port1];
  }

  function releaseArchiveReads(lane: TerrainPageLane) {
    if (lane.connection === undefined) return;
    archiveReadWorker?.postMessage({
      kind: "disconnect",
      connection: lane.connection,
    } satisfies ArchiveReadWorkerRequest);
    lane.connection = undefined;
  }

  function openTerrainPagesWorker(lane = terrainPages) {
    if (lane.unavailable) return;
    if (lane.worker) return lane.worker;
    const { files, cache } = currentInputs();
    if (!files["common.rpf"] || !files[rpf9ExecutableName]) return;
    const reportClosed = () => {
      if (lane === centerTerrainPages)
        reportStoppedExploreWorker(
          pipelineTrace,
          "Center bake",
          "Center decoder",
          "Center shade worker",
          "Center unpack",
        );
      else
        reportStoppedExploreWorker(
          pipelineTrace,
          "Terrain bake",
          "Texture decoder",
          "Terrain unpack",
          "Bake helper",
        );
    };
    try {
      const worker = new Worker(new URL("./street-terrain-pages-worker.js", import.meta.url), {
        type: "module",
      });
      const onWorkerFailure = () => {
        if (lane.worker !== worker) return;
        worker.terminate();
        reportClosed();
        lane.worker = undefined;
        lane.unavailable = true;
        releaseArchiveReads(lane);
        for (const fallback of lane.pending.values()) fallback();
        lane.pending.clear();
      };
      worker.onmessage = ({
        data: { ticket, event, transfer },
      }: MessageEvent<TerrainPageWorkerResult>) => {
        if (lane.worker !== worker || !lane.pending.delete(ticket)) return;
        if (lane === centerTerrainPages) {
          worker.terminate();
          reportClosed();
          lane.worker = undefined;
          releaseArchiveReads(lane);
        }
        send(event, transfer);
      };
      lane.fail = onWorkerFailure;
      worker.onerror = onWorkerFailure;
      worker.onmessageerror = onWorkerFailure;
      try {
        let readPorts: [MessagePort, MessagePort] | undefined;
        try {
          readPorts = connectArchiveReads(lane);
        } catch {
          releaseArchiveReads(lane);
        }
        worker.postMessage(
          {
            kind: "open",
            files,
            cache,
            readPorts,
            pipelineTrace,
            center: lane === centerTerrainPages,
            shadeHelper: shadeHelper && lane === terrainPages,
          } satisfies TerrainPageWorkerRequest,
          readPorts ?? [],
        );
        if (lane === terrainPages && terrainPageOrder)
          worker.postMessage({
            kind: "pageOrder",
            pages: terrainPageOrder,
          } satisfies TerrainPageWorkerRequest);
      } catch (error) {
        worker.terminate();
        reportClosed();
        releaseArchiveReads(lane);
        throw error;
      }
      return (lane.worker = worker);
    } catch {
      lane.unavailable = true;
    }
  }

  function reset() {
    archiveReadWorker?.terminate();
    archiveReadWorker = undefined;
    archiveReadsUnavailable = false;
    terrainPageOrder = undefined;
    for (const lane of [terrainPages, centerTerrainPages]) {
      lane.worker?.terminate();
      lane.worker = undefined;
      lane.unavailable = false;
      lane.connection = undefined;
      lane.fail = undefined;
      lane.pending.clear();
    }
  }

  function setShadeHelper(enabled: boolean) {
    shadeHelper = enabled;
    terrainPages.worker?.postMessage({
      kind: "setShadeHelper",
      enabled: shadeHelper,
    } satisfies TerrainPageWorkerRequest);
  }

  function setPageOrder(pages: readonly string[]) {
    terrainPageOrder = pages;
    terrainPages.worker?.postMessage({
      kind: "pageOrder",
      pages: terrainPageOrder,
    } satisfies TerrainPageWorkerRequest);
  }

  function dispatch(
    request: Extract<Request, { kind: "streetTexture" }>,
    source: NonNullable<Extract<TerrainPageWorkerRequest, { kind: "page" }>["source"]>,
    readLocally: () => void,
  ) {
    const queuePage = (lane: TerrainPageLane, fallback: () => void) => {
      const endDispatch = trace?.("Dispatch page", request.id);
      const worker = openTerrainPagesWorker(lane);
      if (!worker) {
        endDispatch?.();
        return false;
      }
      const ticket = ++terrainPageTicket;
      try {
        worker.postMessage({
          kind: "page",
          ticket,
          request,
          source,
          dispatchedAt: trace?.enabled ? streetPipelineClock() : undefined,
        } satisfies TerrainPageWorkerRequest);
      } catch {
        endDispatch?.();
        if (lane === centerTerrainPages) {
          worker.terminate();
          lane.worker = undefined;
          releaseArchiveReads(lane);
        }
        return false;
      }
      lane.pending.set(ticket, fallback);
      endDispatch?.();
      return true;
    };
    const queueOrdinaryPage = () => {
      if (!queuePage(terrainPages, readLocally)) readLocally();
    };
    if (
      request.centerTerrainLookahead !== isolatedCenterTerrainPage ||
      source.sectorOnly ||
      centerTerrainPages.pending.size ||
      !queuePage(centerTerrainPages, queueOrdinaryPage)
    )
      queueOrdinaryPage();
  }

  return { open: openTerrainPagesWorker, reset, setShadeHelper, setPageOrder, dispatch };
}
