import type { Metadata } from "next";
import { Install } from "../../../components/Install";

export const metadata: Metadata = { title: "Install" };

export default function InstallPage() {
  return <Install />;
}
