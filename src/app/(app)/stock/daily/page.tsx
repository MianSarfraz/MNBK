import type { Metadata } from "next";
import DailyStockPage from "@/views/daily-stock";

export const metadata: Metadata = { title: "Daily stock check", description: "Day-by-day nakasi out, sold and stock left, to match with the written registers." };

export default function Page() {
  return <DailyStockPage />;
}
