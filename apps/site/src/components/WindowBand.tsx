import { WindowList } from "./WindowList.tsx";
import { WindowRail } from "./WindowRail.tsx";
import { WindowReader } from "./WindowReader.tsx";

export function WindowBand() {
  return (
    <section className="wrap stage-wrap" id="inbox">
      <div className="stage">
        <div className="stage-top">
          <div>
            <h2>One calm window.</h2>
            <p className="lead">
              The people who need you, in one list. Busy groups stay out until someone mentions you.
              Go on, open one.
            </p>
          </div>
          <div className="switch" role="group" aria-label="Look of the app">
            <button type="button" aria-pressed="true" data-look="dark">
              Dark
            </button>
            <button type="button" aria-pressed="false" data-look="light">
              Light
            </button>
          </div>
        </div>
        <div className="app" id="app">
          <WindowRail />
          <WindowList />
          <WindowReader />
        </div>
      </div>
    </section>
  );
}
