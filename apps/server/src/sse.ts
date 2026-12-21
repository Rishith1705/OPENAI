import type { Response } from "express";

/** Starts a server-sent event stream and returns a function that sends one event. */
export function openStream(res: Response) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  return (event: object) => void (res.writableEnded || res.write(`data: ${JSON.stringify(event)}\n\n`));
}
