import { definePlugin } from "vite-plus/lint/plugins";

import { effectRules } from "./effectRules.ts";
import { hygieneRules } from "./hygieneRules.ts";
import { structuralRules } from "./structuralRules.ts";

export default definePlugin({
  meta: { name: "airdust" },
  rules: {
    ...hygieneRules,
    ...structuralRules,
    ...effectRules,
  },
});
