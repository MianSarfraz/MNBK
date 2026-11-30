import type { Metadata } from "next";
import VendorsPage from "@/views/vendors";

export const metadata: Metadata = { title: "Vendors", description: "Coal, wood and boora agents: what we owe each, purchases, payments and bricks sold to them." };

export default function Page() {
  return <VendorsPage />;
}
