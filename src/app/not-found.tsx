import type { Metadata } from "next";
import { BrandMark } from "../ui/Brand";

export const metadata: Metadata = { title: "Not here" };

/** An address nobody has anything at. It says so and offers the one place
 *  everybody was probably going. */
export default function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center bg-page px-6">
      <section className="grid max-w-sm justify-items-center text-center">
        <span className="text-ink">
          <BrandMark size={32} />
        </span>
        <h1 className="mt-5 mb-0 text-[18px] font-semibold text-ink">
          There is nothing at this address
        </h1>
        <p className="mt-1 mb-0 text-[14px] leading-6 text-pretty text-soft">
          The link may be old or mistyped. Your workbooks are where you left
          them.
        </p>
        <a className="t-button t-button-primary mt-5" href="/">
          Open Tend
        </a>
      </section>
    </main>
  );
}
