import { glob, readFile } from "node:fs/promises";

// Keep palette decisions in src/ui. Scan both stylesheets and inline styles.
const literal =
  /#(?:[\da-f]{8}|[\da-f]{6}|[\da-f]{4}|[\da-f]{3})\b|\b(?:rgba?|hsla?|hwb|(?:ok)?lch|(?:ok)?lab|color)\(\s*(?!var\()/i;
for await (const path of glob("src/features/**/*.{css,tsx,ts}")) {
  if (/\.(?:test|stories)\.[jt]sx?$/.test(path)) continue;
  const lines = (await readFile(path, "utf8")).split("\n");
  lines.forEach((line, index) => {
    if (literal.test(line)) {
      console.error(`${path}:${String(index + 1)} — use a palette token from src/ui/tokens.css`);
      process.exitCode = 1;
    }
  });
}
