import { streetPipelineActivity, type StreetPipelineEvent } from "./street-pipeline-trace";
import { streetPipelineCapture } from "../streaming/street-streaming-constants";

export class StreetPipelineCapture {
  private readonly events: StreetPipelineEvent[] = [];
  private droppedEvents = 0;

  constructor(private readonly startedAt: number) {}

  record(event: StreetPipelineEvent) {
    if (this.events.length === streetPipelineCapture.maxEvents) {
      this.events.splice(0, streetPipelineCapture.trimEvents);
      this.droppedEvents += streetPipelineCapture.trimEvents;
    }
    this.events.push(event);
  }

  oldestAt() {
    return this.droppedEvents ? (this.events[0]?.at ?? this.startedAt) : this.startedAt;
  }

  wasTrimmed() {
    return this.droppedEvents > 0;
  }

  export(
    exportedAt: number,
    context: {
      schedulerEnabled: boolean;
      helperEnabled?: boolean;
      viewport: { width: number; height: number; devicePixelRatio: number };
    },
  ) {
    const offset = (at: number) => Math.round((at - this.startedAt) * 100) / 100;
    const events = this.events.map(({ at, ...event }) => ({
      ...event,
      type: "kind" in event ? "queue" : "lane" in event ? "span-start" : "span-end",
      ...("stage" in event ? { activity: streetPipelineActivity[event.stage] } : {}),
      ...("archive" in event &&
        event.archive && {
          archive: {
            brokerReadId: event.archive.brokerReadId,
            acceptedAtMs: offset(event.archive.acceptedAt),
            startedAtMs: offset(event.archive.startedAt),
            readyAtMs: offset(event.archive.readyAt),
            sentAtMs: offset(event.archive.sentAt),
          },
        }),
      atMs: offset(at),
    }));
    return {
      schemaVersion: 1,
      timeUnit: "milliseconds",
      durationMs: offset(exportedAt),
      droppedEvents: this.droppedEvents,
      ...context,
      events,
    };
  }
}
