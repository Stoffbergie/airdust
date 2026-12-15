import { definePlugin } from "vite-plus/lint/plugins";

import { hygieneRules } from "./hygieneRules.ts";
import { structuralRules } from "./structuralRules.ts";

export default definePlugin({
  meta: { name: "teamdust" },
  rules: {
    ...hygieneRules,
    ...structuralRules,
  },
});
