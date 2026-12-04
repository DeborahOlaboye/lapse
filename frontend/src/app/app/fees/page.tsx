import type { Metadata } from "next";
import { Fees } from "../../../components/Fees";

export const metadata: Metadata = { title: "Fees" };

export default function FeesPage() {
  return <Fees />;
}
