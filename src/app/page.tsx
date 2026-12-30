import { connection } from "next/server";
import { TendClient } from "./tend-client";

export default async function Page() {
  await connection();
  return <TendClient />;
}
