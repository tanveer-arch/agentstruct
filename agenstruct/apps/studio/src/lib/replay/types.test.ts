import { expect, test } from "vitest";
import {
  lastIndexAtOrBefore,
  summarizeReplay,
  totalDurationMs,
  type ReplayEvent,
} from "./types";

function event(line: number, name: string, offset: number | null): ReplayEvent {
  return {
    id: `event-${line}`,
    run_id: "fixture",
    event: name,
    _line: line,
    _offset_ms: offset,
  };
}

test("seeking reveals tied events together, including intervening untimed events", () => {
  const events = [
    event(1, "run_started", 0),
    event(2, "model_request", null),
    event(3, "model_response", 50),
    event(4, "run_completed", 50),
  ];

  expect(lastIndexAtOrBefore(events, 49)).toBe(0);
  expect(lastIndexAtOrBefore(events, 50)).toBe(3);
  expect(totalDurationMs(events)).toBe(50);
});

test("empty and untimed traces have no automatically revealed events", () => {
  for (const events of [[], [event(1, "run_started", null)]]) {
    expect(totalDurationMs(events)).toBe(0);
    expect(lastIndexAtOrBefore(events, 100)).toBe(-1);
  }
});

test("a mock response can record zero cost without reporting token usage", () => {
  const summary = summarizeReplay([
    event(1, "model_request", 0),
    { ...event(2, "model_response", 10), mock: true, cost_usd: 0 },
  ]);

  expect(summary).toMatchObject({
    mock: true,
    modelCalls: 1,
    costUsd: 0,
    totalTokens: null,
    durationMs: 10,
  });
});
