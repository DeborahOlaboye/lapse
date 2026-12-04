import type { Metadata } from "next";
import { Approvals } from "../../components/Approvals";

export const metadata: Metadata = { title: "Approvals" };

export default function ApprovalsPage() {
  return <Approvals />;
}
