import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof AppError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message } });
  } else if (err instanceof ZodError) {
    const issues = err.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    res.status(400).json({ error: { code: "INVALID_INPUT", message: "Some fields are invalid", issues } });
  } else if (typeof err?.status === "number" && err.status >= 400 && err.status < 500) {
    // Raised by Express itself, e.g. malformed JSON or a body that is too large.
    res.status(err.status).json({ error: { code: "BAD_REQUEST", message: "The request could not be read" } });
  } else {
    console.error(err);
    res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong" } });
  }
};
