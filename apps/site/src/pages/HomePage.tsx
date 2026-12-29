import { CalendarBand } from "../components/CalendarBand.tsx";
import { CallBand } from "../components/CallBand.tsx";
import { ChatBand } from "../components/ChatBand.tsx";
import { EndingBand } from "../components/EndingBand.tsx";
import { HeroBand } from "../components/HeroBand.tsx";
import { OrbitBand } from "../components/OrbitBand.tsx";
import { QuestionsBand } from "../components/QuestionsBand.tsx";
import { SearchBand } from "../components/SearchBand.tsx";
import { SettleBand } from "../components/SettleBand.tsx";
import { SetupBand } from "../components/SetupBand.tsx";
import { SiteFooter } from "../components/SiteFooter.tsx";
import { SiteLayout } from "../components/SiteLayout.tsx";
import { WindowBand } from "../components/WindowBand.tsx";

export function HomePage() {
  return (
    <SiteLayout
      title="Airdust: one inbox for mail, Teams, Slack and WhatsApp on your Mac"
      description="One inbox for your mail, Teams, Slack, WhatsApp and calendar, built around the apps already on your Mac."
      canonicalUrl="https://airdust.stoff.dev/"
      script="/src/client/main.ts"
    >
      <HeroBand />
      <main>
        <WindowBand />
        <OrbitBand />
        <ChatBand />
        <SettleBand />
        <SearchBand />
        <CalendarBand />
        <CallBand />
        <SetupBand />
        <QuestionsBand />
        <EndingBand />
      </main>
      <SiteFooter />
      <canvas id="flight" aria-hidden="true" />
    </SiteLayout>
  );
}
