"use client";

import dynamic from "next/dynamic";
import { SessionGate } from "../SessionGate";

const Workspace = dynamic(() => import("../Workspace"), {
  ssr: false,
  loading: () => (
    <main
      className="grid min-h-dvh place-items-center bg-page text-[14px] text-dim"
      role="status"
    >
      Opening your workbook…
    </main>
  ),
});

export function TendClient() {
  return (
    <SessionGate>
      <Workspace />
    </SessionGate>
  );
}
