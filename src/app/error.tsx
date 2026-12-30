"use client";

export default function WorkspaceError({
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return (
    <main className="grid min-h-dvh place-items-center bg-page px-6">
      <section className="grid max-w-sm justify-items-center text-center">
        <h1 className="m-0 text-[18px] font-semibold text-ink">
          Tend couldn’t open this screen
        </h1>
        <p className="mt-1 mb-0 text-[14px] leading-6 text-pretty text-soft">
          Everything you saved is still there. Opening it again usually helps.
        </p>
        <button
          type="button"
          onClick={reset}
          className="t-button t-button-primary mt-5"
        >
          Try again
        </button>
      </section>
    </main>
  );
}
