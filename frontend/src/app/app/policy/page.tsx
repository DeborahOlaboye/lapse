import type { Metadata } from "next";
import { Policy } from "../../../components/Policy";

export const metadata: Metadata = { title: "Policy" };

export default function PolicyPage() {
  return <Policy />;
}
