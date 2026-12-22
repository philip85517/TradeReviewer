"use client";

import { useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { SimulationLibrary } from "../components/simulation-library/simulation-library";
import { createMockReadPort } from "../lib/simulation-library/mock-read-port";
import { decodePreviewLocation } from "../lib/simulation-library/preview-url";

export function PreviewFixture() {
  const search = useSearchParams();
  const location = decodePreviewLocation(search.toString());
  const port = useMemo(() => createMockReadPort(location.scenario), [location.scenario]);
  return <SimulationLibrary key={location.scenario} port={port} initialLocation={location} />;
}
