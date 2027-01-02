import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        // A server action answers anyone signed in, with any id they send.
        {
          selector: "Program:has(> ExpressionStatement[directive='use server']) CallExpression[callee.name='rawRecord']",
          message: "rawRecord ignores sharing. Use recordFor (src/lib/data/record-guard.ts), or say here what checks access instead.",
        },
        {
          selector: "CallExpression[callee.property.name='slice'][callee.object.callee.property.name='toISOString'][callee.object.callee.object.type='NewExpression'][callee.object.callee.object.arguments.length=0]",
          message: "This is the day in UTC, which is yesterday in India until 5:30 a.m. Use istDay() from src/lib/india.ts.",
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
