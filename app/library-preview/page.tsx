import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PreviewFixture } from "./preview-fixture";

export default function LibraryPreviewPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <Suspense><PreviewFixture /></Suspense>;
}
