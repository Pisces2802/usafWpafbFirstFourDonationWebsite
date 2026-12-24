/**
 * Fails when the repository shows signs of injected code. This project has been hit by malware
 * that hides an obfuscated payload far off-screen at the end of a line in a config file, adds a
 * `node <file> &&` prefix to the package scripts, and stops ignoring `.env` files so secrets get
 * committed. Run with `pnpm check:integrity`; CI runs it before installing or executing anything.
 *
 * It reads files and never imports or runs them.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const CODE_FILE = /\.(?:[cm]?[jt]sx?|json|ya?ml)$|^[^./]+$/;
const SKIPPED = /^(?:pnpm-lock\.yaml|drizzle\/meta\/)/;
/** Off-screen padding before more code on the same line. */
const HIDDEN_CODE = /\S[ \t]{40,}\S/;
const MAX_LINE_LENGTH = 2000;
const LIFECYCLE_SCRIPTS = ["preinstall", "install", "postinstall", "prepare", "prepublish"];
/** Package scripts may only run files from `scripts/`. */
const FOREIGN_NODE_FILE = /(?:^|&&|\|\||;)\s*node\s+(?!scripts\/)\S+/;

const problems = [];

const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
  .split("\0")
  .filter((file) => file && CODE_FILE.test(file) && !SKIPPED.test(file));

for (const file of files) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    continue; // Deleted in the working tree but not yet committed.
  }
  if (text.includes("\0")) continue;

  text.split(/\r?\n/).forEach((line, index) => {
    const where = `${file}:${index + 1}`;
    if (HIDDEN_CODE.test(line)) problems.push(`${where} has code after a long run of whitespace`);
    if (line.length > MAX_LINE_LENGTH) {
      problems.push(`${where} is ${line.length} characters long`);
    }
  });
}

const { scripts = {} } = JSON.parse(readFileSync("package.json", "utf8"));
for (const [name, command] of Object.entries(scripts)) {
  if (LIFECYCLE_SCRIPTS.includes(name)) {
    problems.push(`package.json has a "${name}" script, which runs on every install`);
  }
  if (FOREIGN_NODE_FILE.test(command)) {
    problems.push(`package.json "${name}" runs a file outside scripts/: ${command}`);
  }
}

const ignored = readFileSync(".gitignore", "utf8").split(/\r?\n/);
if (!ignored.some((line) => /^\.env\*?$/.test(line.trim()))) {
  problems.push(".gitignore no longer ignores .env files");
}

if (problems.length > 0) {
  console.error(
    `Repository integrity check failed:\n${problems.map((p) => `  - ${p}`).join("\n")}`,
  );
  console.error("\nDon't run dev, build or lint until these are understood.");
  process.exit(1);
}

console.log(`Repository integrity check passed (${files.length} files).`);
