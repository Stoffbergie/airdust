import { AgentAskBand } from "../components/AgentAskBand.tsx";
import { AgentScopeBand } from "../components/AgentScopeBand.tsx";
import { ComposerBand } from "../components/ComposerBand.tsx";
import { DuskFooterBand } from "../components/DuskFooterBand.tsx";
import { FaqSection } from "../components/FaqSection.tsx";
import { HeroBand } from "../components/HeroBand.tsx";
import { HorizonBand } from "../components/HorizonBand.tsx";
import { IconSprite } from "../components/IconSprite.tsx";
import { InboxListBand } from "../components/InboxListBand.tsx";
import { SiteLayout } from "../components/SiteLayout.tsx";

export function HomePage() {
  return (
    <SiteLayout
      title="Airdust · Clear the air."
      description="Mail, Teams, and Calendar in one calm Mac app. Plug in Claude or Codex for instant local answers across all three."
      canonicalUrl="https://airdust.stoff.dev/"
      preloadHero
    >
      <IconSprite />
      <main>
        <HeroBand />
        <InboxListBand />
        <div className="continuous-sky">
          <AgentAskBand />
          <AgentScopeBand />
          <HorizonBand />
        </div>
        <section id="privacy" className="band-trust">
          <div className="wrap">
            <ComposerBand />
            <FaqSection />
          </div>
        </section>
      </main>
      <DuskFooterBand />
    </SiteLayout>
  );
}
