import { Picture } from "./Picture.tsx";
import { SiteIcon } from "./SiteIcon.tsx";

export function AgentAskBand() {
  return (
    <section className="band-ask">
      <div className="ask-beam-bg" aria-hidden="true">
        <Picture
          avifSrcSet="/images/dark-dust-768.avif 768w, /images/dark-dust-1344.avif 1344w"
          webpSrcSet="/images/dark-dust-768.webp 768w, /images/dark-dust-1344.webp 1344w"
          fallbackSrc="/images/dark-dust.jpg"
          sizes="100vw"
          alt=""
          width={1344}
          height={756}
          pictureClassName="band-bg-pic"
          className="band-bg-img band-bg-top"
        />
      </div>

      <div className="wrap text-center">
        <h2 className="display ask-h2">
          Ask your agent.
          <br />
          Every answer brings receipts.
        </h2>
        <p className="ask-sub">
          No built-in AI. Plug in Claude, Codex, or any assistant you already use, and Airdust hands
          it exact emails, chats, and meetings from your Mac in milliseconds.
        </p>

        <div className="ask-radial-pool">
          <div className="ask-card">
            <div className="ask-card-head">
              <span className="ask-agent-tag">
                <SiteIcon id="claude" size={15} />
                <span>Claude Desktop</span>
              </span>
              <span className="tabular">Today · 09:45</span>
            </div>

            <div className="ask-q">“What does Annelie need from me before Thursday?”</div>

            <div className="ask-body">
              <p className="ask-answer">
                Your sign-off on <strong>slides 6 and 9 of the board deck</strong> with the updated
                runway table. She emailed the deck this morning, nudged you in{" "}
                <strong>product-launch</strong>, and you’re meeting for{" "}
                <strong>Q4 runway sign-off today at 14:00</strong>.
              </p>

              <div>
                <div className="ask-src">
                  <div className="ask-src-left">
                    <Picture
                      avifSrcSet="/images/avatar-annelie.avif"
                      webpSrcSet="/images/avatar-annelie.webp"
                      fallbackSrc="/images/avatar-annelie.jpg"
                      alt="Annelie Kruger"
                      width={20}
                      height={20}
                      className="avatar-20"
                    />
                    <span className="ask-src-title">Annelie Kruger</span>
                    <span className="ask-src-meta">
                      Q4 board deck: runway table updated · Q4-board-deck-v4.pdf
                    </span>
                  </div>
                  <span className="ask-src-time">09:42</span>
                </div>

                <div className="ask-src">
                  <div className="ask-src-left">
                    <span className="emblem-launch emblem-20" aria-hidden="true" />
                    <span className="ask-src-title">product-launch</span>
                    <span className="ask-src-meta">
                      Annelie: “Let me know once slide 6 looks right before Thursday”
                    </span>
                  </div>
                  <span className="ask-src-time">09:18</span>
                </div>

                <div className="ask-src">
                  <div className="ask-src-left">
                    <SiteIcon id="calendar" size={22} className="cal-icon-22" />
                    <span className="ask-src-title">Q4 runway sign-off</span>
                    <span className="ask-src-meta">With Annelie Kruger · 30 min</span>
                  </div>
                  <span className="ask-src-time">Today 14:00</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
