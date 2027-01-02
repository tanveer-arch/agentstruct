import { expect, test } from "vitest";
import { deltaText } from "./types";

const formatMs = (value: number) => `${value.toFixed(1)} ms`;

test("comparison deltas distinguish missing data from measured zero", () => {
  expect(deltaText(null, formatMs)).toBe("Unavailable");
  expect(deltaText(0, formatMs)).toBe("0.0 ms");
});

test("comparison deltas apply a single sign to the formatted magnitude", () => {
  expect(deltaText(12.34, formatMs)).toBe("+12.3 ms");
  expect(deltaText(-12.34, formatMs)).toBe("−12.3 ms");
});
