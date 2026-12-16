import { FAQ_ITEMS } from "../data/siteContent.ts";
import { SiteIcon } from "./SiteIcon.tsx";

export function FaqSection() {
  return (
    <div id="questions" className="split-4-8">
      <div>
        <h2 className="display faq-h2">Questions</h2>
        <p className="faq-sub">Short answers about how Airdust works with your accounts.</p>
      </div>

      <div>
        {FAQ_ITEMS.map((item) => (
          <details key={item.q} className="faq-item">
            <summary className="faq-q">
              <span>{item.q}</span>
              <SiteIcon id="plus" size={18} className="faq-chev" />
            </summary>
            <p className="faq-a">{item.a}</p>
          </details>
        ))}
      </div>
    </div>
  );
}
