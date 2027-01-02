import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Integrate — BYOA Capability Matrix — Agenstruct",
  description:
    "Live BYOA Level 1 capability matrix served by the Python core, showing what the outer wrapper can and cannot enforce.",
};

export default function IntegrateLayout({ children }: { children: React.ReactNode }) {
  return children;
}
