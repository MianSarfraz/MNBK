import type { Metadata } from "next";
import { redirect } from "next/navigation";
import PeoplePage from "@/views/people";

export const metadata: Metadata = { title: "People", description: "Workers, employees, customers and vendors with balances." };

export default async function Page({ params }: { params: Promise<{ kind: string }> }) {
  // Vendors have their own, more detailed pages.
  if ((await params).kind === "vendor") redirect("/vendors");
  return <PeoplePage />;
}
