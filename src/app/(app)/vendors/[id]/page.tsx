import type { Metadata } from "next";
import { VendorPage } from "@/views/vendors";

export const metadata: Metadata = { title: "Vendor", description: "One vendor's purchases, truck fare, payments, bricks sold and running balance." };

export default function Page() {
  return <VendorPage />;
}
