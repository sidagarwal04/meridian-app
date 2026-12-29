import { PageShell } from "@/components/PageShell";
import { Rewind } from "./Rewind";

export const metadata = {
  title: "Rewind",
  description: "Turn your Google Maps Timeline into a vertical travel recap, privately in your browser.",
};

export default function Page() {
  return <PageShell><Rewind /></PageShell>;
}
