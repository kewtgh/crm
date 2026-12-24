import { defineConfig, globalIgnores } from "eslint/config";
import { fixupConfigRules } from "@eslint/compat";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  // Next's React/import/a11y plugins still use RuleContext APIs removed in ESLint 10.
  ...fixupConfigRules([...nextVitals, ...nextTs]),
  {
    // Prisma emits empty type maps. CI re-emits and typechecks this exact file.
    files: ["planning-source/education-intelligent-crm-planning-v1/src/prisma/contract.d.ts"],
    rules: { "@typescript-eslint/no-empty-object-type": ["error", { allowObjectTypes: "always" }] },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "work/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
