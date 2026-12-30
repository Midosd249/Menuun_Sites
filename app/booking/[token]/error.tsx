"use client";
import ErrorBoundary from "@/app/error-boundary";
export default function Error(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorBoundary {...props} source="booking/token" />;
}
