#!/usr/bin/env node
// Review-category modelling and false-positive suppression heuristics in
// this skill draw on PR-Agent (https://github.com/The-PR-Agent/pr-agent),
// used under its permissive licence. No PR-Agent code is vendored.
"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/skill-scripts/code-review.ts
var code_review_exports = {};
__export(code_review_exports, {
  _classify: () => _classify,
  _readCumulativeDiff: () => readCumulativeDiff,
  _resultLine: () => _resultLine,
  createFindingsGate: () => createFindingsGate,
  runReview: () => runReview
});
module.exports = __toCommonJS(code_review_exports);
var fs10 = __toESM(require("fs"));
var path10 = __toESM(require("path"));

// src/types.ts
var SUPPORTED_HARNESSES = [
  "claude",
  "codex",
  "cursor",
  "gemini",
  "copilot",
  "opencode"
];

// src/skill-scripts/shared/git-utils.ts
var fs = __toESM(require("fs"));
var import_child_process = require("child_process");
var GIT_OUTPUT_LIMIT = 64 * 1024 * 1024;
var run = (args, opts) => (0, import_child_process.execFileSync)("git", [...args], {
  cwd: opts.cwd,
  input: opts.input,
  encoding: "utf8",
  stdio: ["pipe", "pipe", "pipe"],
  maxBuffer: GIT_OUTPUT_LIMIT
});
var execGit = (args, opts = {}) => {
  try {
    const out = run(args, opts);
    return opts.trim === false ? out : out.trim();
  } catch {
    return null;
  }
};
var execGitDiffAllowingChanges = (args, opts = {}) => {
  try {
    return run(args, opts);
  } catch (error) {
    const failure = error;
    if (failure.status === 1 && typeof failure.stdout === "string" && failure.stdout.length > 0) {
      return failure.stdout;
    }
    return null;
  }
};
var splitNulDelimited = (listing) => listing.split("\0").filter((entry) => entry.length > 0);
var isCommitSha = (value) => typeof value === "string" && /^[0-9a-f]{40}$/i.test(value);
var readBaseCommit = (filePath) => {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const candidate = parsed?.baseCommit;
    return isCommitSha(candidate) ? candidate : null;
  } catch {
    return null;
  }
};

// src/skill-scripts/shared/review-scope.ts
var GENERATED_ATTRIBUTES = ["linguist-generated", "linguist-vendored"];
var ATTRIBUTE_UNMARKED = /* @__PURE__ */ new Set(["unspecified", "unset", "false"]);
var attributeExcluded = (workspace, files) => {
  const excluded = /* @__PURE__ */ new Set();
  if (files.length === 0) return excluded;
  const report = execGit(
    ["-C", workspace, "check-attr", "--stdin", "-z", ...GENERATED_ATTRIBUTES],
    { input: files.map((file) => `${file}\0`).join(""), trim: false }
  );
  if (report === null) return null;
  const fields = report.split("\0");
  for (let i = 0; i + 2 < fields.length; i += 3) {
    if (!ATTRIBUTE_UNMARKED.has(fields[i + 2])) excluded.add(fields[i]);
  }
  return excluded;
};
var excludedPaths = (workspace, baseCommit) => {
  const changed = execGit(
    ["-C", workspace, "diff", "--no-renames", "--name-only", "-z", baseCommit, "--"],
    { trim: false }
  );
  if (changed === null) return null;
  const excluded = attributeExcluded(workspace, splitNulDelimited(changed));
  return excluded === null ? null : [...excluded];
};
var untrackedPaths = (workspace) => {
  const listed = execGit(
    [
      "-c",
      "core.quotePath=false",
      "-C",
      workspace,
      "ls-files",
      "--others",
      "--exclude-standard",
      "-z"
    ],
    { trim: false }
  );
  if (listed === null) return null;
  const files = splitNulDelimited(listed);
  const excluded = attributeExcluded(workspace, files);
  if (excluded === null) return null;
  return files.filter((file) => !excluded.has(file));
};
var untrackedDiff = (workspace, file) => execGitDiffAllowingChanges([
  "-C",
  workspace,
  "diff",
  "--no-index",
  "--src-prefix=a/",
  "--dst-prefix=b/",
  "--",
  "/dev/null",
  file
]);
var readCumulativeDiff = (workspace, baseCommit) => {
  const excluded = excludedPaths(workspace, baseCommit);
  if (excluded === null) return null;
  const tracked = execGit([
    "-C",
    workspace,
    "diff",
    baseCommit,
    "--",
    ".",
    ...excluded.map((file) => `:(exclude,literal)${file}`)
  ]);
  if (tracked === null) return null;
  const untracked = untrackedPaths(workspace);
  if (untracked === null) return null;
  const added = [];
  for (const file of untracked) {
    const diff = untrackedDiff(workspace, file);
    if (diff === null) return null;
    if (diff.trim() !== "") added.push(diff);
  }
  return [tracked, ...added].filter((part) => part.trim() !== "").join("\n");
};

// src/skill-scripts/shared/review-delivery.ts
var crypto = __toESM(require("crypto"));
var makeDeliveryToken = () => crypto.randomBytes(6).toString("hex");
var beginMarker = (token) => `<<<BEGIN REVIEW XML ${token}>>>`;
var endMarker = (token) => `<<<END REVIEW XML ${token}>>>`;
var ANSI_PATTERN = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;
var extractReviewDocument = (stdout, token) => {
  const clean = stdout.replace(ANSI_PATTERN, "");
  const begin = beginMarker(token);
  const end = endMarker(token);
  let searchFrom = clean.length;
  while (searchFrom >= 0) {
    const endIndex = clean.lastIndexOf(end, searchFrom);
    if (endIndex === -1) return null;
    const beginIndex = clean.lastIndexOf(begin, endIndex);
    if (beginIndex === -1) return null;
    const inner = clean.slice(beginIndex + begin.length, endIndex).trim();
    if (inner.startsWith("<?xml") || inner.startsWith("<review")) return inner;
    searchFrom = beginIndex - 1;
  }
  return null;
};
var buildReviewerPrompt = (input) => `Strikethroo code review gate \u2014 Plan ${input.planId}.

You are the independent reviewer, running in a fresh session. Do not resume or consult any earlier conversation. All context comes from the mandate, plan, schema, and diff named below.
Do not edit, create, or delete source files. Do not run formatters or commit.
Report finding counts, then print one complete findings document as your final output.

Repository / workspace root: ${input.workspace}
Strikethroo workspace root: ${input.strikethrooRoot}
Plan document (read it in full): ${input.planFile}
Review mandate hook: ${input.hookFile}
Findings schema to validate against: ${input.xsdFile}
Base commit anchoring this plan's scope: ${input.baseCommit}

## How to deliver your findings

Print the complete XML document, beginning with its XML declaration, between these exact lines:

${beginMarker(input.deliveryToken)}
... the complete findings document, beginning with its XML declaration ...
${endMarker(input.deliveryToken)}

Copy the delimiters exactly; never invent a token. Print nothing after the closing line.
Do not write the document to a file. Only stdout is read. Validate against the schema above;
an incomplete or invented document fails review. If you cannot read the repository or perform
the review, report that failure without emitting a findings block.

## Review mandate (authoritative \u2014 it overrides the reviewer instructions below)

${input.hookContent.trim()}

## Reviewer instructions

${input.skillInstructions.trim()}

## Cumulative diff

Produced with \`git diff ${input.baseCommit} --\` in ${input.workspace}, from the recorded base
commit against the current working tree. Committed and uncommitted changes are both in scope.
Review this cumulative diff, not an incremental one.
${input.diff.trim().length === 0 ? "\nThe cumulative diff is empty. Emit a <review> with no <file> children and report\nzero findings. That is not an error." : `
<<<BEGIN CUMULATIVE DIFF>>>
${input.diff}
<<<END CUMULATIVE DIFF>>>`}
`;

// src/skill-scripts/shared/root.ts
var fs2 = __toESM(require("fs"));
var path = __toESM(require("path"));
var EXPECTED_SCHEMA = true ? 4 : 4;
var isStrikethrooRootDir = (strikethrooPath, requireVersion = true) => {
  try {
    if (!fs2.lstatSync(strikethrooPath).isDirectory()) return false;
    const metadataPath = path.join(strikethrooPath, ".init-metadata.json");
    const metadata = JSON.parse(fs2.readFileSync(metadataPath, "utf8"));
    return typeof metadata === "object" && metadata !== null && (!requireVersion || "version" in metadata);
  } catch {
    return false;
  }
};
var getStrikethrooAt = (directory) => {
  const strikethrooPath = path.join(directory, ".ai", "strikethroo");
  return isStrikethrooRootDir(strikethrooPath) ? strikethrooPath : null;
};
var checkWorkspaceSchema = (strikethrooRoot) => {
  let metadata;
  try {
    metadata = JSON.parse(
      fs2.readFileSync(path.join(strikethrooRoot, ".init-metadata.json"), "utf8")
    );
  } catch {
    return;
  }
  const actual = typeof metadata.workspaceSchemaVersion === "number" ? metadata.workspaceSchemaVersion : 1;
  if (actual === EXPECTED_SCHEMA) return;
  if (actual < EXPECTED_SCHEMA) {
    process.stderr.write(
      `Workspace schema v${actual} is older than this skill requires (v${EXPECTED_SCHEMA}). Re-run \`npx strikethroo init\` with the latest CLI to update.
`
    );
  } else {
    process.stderr.write(
      `This skill (built for workspace schema v${EXPECTED_SCHEMA}) is older than the workspace (v${actual}). Re-run \`npx skills add e0ipso/strikethroo\` to update skills.
`
    );
  }
  process.exit(1);
};
var discoverStrikethrooRoot = (startPath = process.cwd()) => {
  let directory = path.resolve(startPath);
  for (; ; ) {
    const root = getStrikethrooAt(directory);
    if (root) return root;
    const parent = path.dirname(directory);
    if (parent === directory) return null;
    directory = parent;
  }
};
var findStrikethrooRoot = (startPath = process.cwd()) => {
  const root = discoverStrikethrooRoot(startPath);
  if (root) checkWorkspaceSchema(root);
  return root;
};

// src/skill-scripts/shared/primitives.ts
var fs3 = __toESM(require("fs"));
var errorMessage = (error) => error instanceof Error ? error.message : String(error);
var isObjectRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var isPlainRecord = (value) => {
  if (!isObjectRecord(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};
var readTextOrNull = (filePath) => {
  try {
    return fs3.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
};
function emitJsonLine(result, exitCode) {
  process.stdout.write(`${JSON.stringify(result)}
`);
  process.exit(exitCode);
}
var assertCoversHarnesses = (registry, name) => {
  const keys = Object.keys(registry).sort();
  if (keys.join("\0") !== [...SUPPORTED_HARNESSES].sort().join("\0")) {
    throw new Error(`${name} registry does not cover SUPPORTED_HARNESSES exactly.`);
  }
};
var unknownKeys = (record, allowed) => Object.keys(record).filter((key) => !allowed.includes(key));

// src/skill-scripts/shared/safe-fs.ts
var fs4 = __toESM(require("fs"));
var path2 = __toESM(require("path"));
var DEFAULT_MAX_READ_BYTES = 8 * 1024 * 1024;
var fail = (error, message) => ({ error, message });
var symlinkRefused = () => fail("symlink", "Symbolic links inside the workspace are not allowed.");
var errno = (err) => typeof err === "object" && err !== null && "code" in err ? String(err.code) : void 0;
var canonicalRootOf = (root) => {
  try {
    return fs4.realpathSync.native(path2.resolve(root));
  } catch {
    return fail("not-found", "Workspace root does not exist.");
  }
};
var resolveContained = (root, input, options = {}) => {
  if (typeof input !== "string" || input.includes("\0")) {
    return fail("invalid-path", "Path is not valid.");
  }
  const givenRoot = path2.resolve(root);
  const canonicalRoot = canonicalRootOf(givenRoot);
  if (typeof canonicalRoot !== "string") return canonicalRoot;
  const rel = path2.isAbsolute(input) ? path2.relative(givenRoot, input) : input;
  const target = path2.resolve(canonicalRoot, rel);
  const relative2 = path2.relative(canonicalRoot, target);
  if (path2.isAbsolute(relative2) || relative2 === ".." || relative2.startsWith(`..${path2.sep}`) || relative2.includes("\0")) {
    return fail("outside-root", "Path is outside the workspace root.");
  }
  const kind = options.expect ?? "file";
  const parts = relative2 === "" ? [] : relative2.split(path2.sep);
  let current = canonicalRoot;
  let stats;
  try {
    stats = fs4.lstatSync(canonicalRoot);
  } catch {
    return fail("fs-error", "Could not inspect path.");
  }
  for (let i = 0; i < parts.length; i += 1) {
    const isLeaf = i === parts.length - 1;
    current = path2.join(current, parts[i]);
    try {
      stats = fs4.lstatSync(current);
    } catch (err) {
      const code = errno(err);
      if (code === "ENOENT" || code === "ENOTDIR") {
        if (isLeaf && options.allowMissingLeaf) {
          return { path: current, relative: relative2, exists: false };
        }
        return fail("not-found", "Path does not exist.");
      }
      return fail("fs-error", "Could not inspect path.");
    }
    if (stats.isSymbolicLink()) return symlinkRefused();
    if (!isLeaf && !stats.isDirectory()) {
      return fail("not-a-directory", "A path component is not a directory.");
    }
  }
  if (kind === "directory" && !stats.isDirectory()) {
    return fail("not-a-directory", "Path is not a directory.");
  }
  if (kind === "file" && !stats.isFile()) {
    return fail("not-a-file", "Path is not a regular file.");
  }
  return { path: current, relative: relative2, exists: true, stats };
};
var readContainedFile = (root, input, options = {}) => {
  const resolved = resolveContained(root, input);
  if ("error" in resolved) return resolved;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_READ_BYTES;
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs4.constants;
  const flags = (O_RDONLY ?? 0) | (O_NOFOLLOW ?? 0) | (O_NONBLOCK ?? 0);
  let fd;
  try {
    fd = fs4.openSync(resolved.path, flags);
  } catch (err) {
    const code = errno(err);
    if (code === "ELOOP") return symlinkRefused();
    if (code === "ENOENT") return fail("not-found", "Path does not exist.");
    return fail("fs-error", "Could not open file.");
  }
  try {
    const opened = fs4.fstatSync(fd);
    if (!opened.isFile()) return fail("not-a-file", "Path is not a regular file.");
    if (O_NOFOLLOW === void 0 && resolved.stats) {
      if (opened.dev !== resolved.stats.dev || opened.ino !== resolved.stats.ino) {
        return fail("symlink", "Path changed between inspection and open.");
      }
    }
    if (opened.size > maxBytes) return fail("too-large", "File exceeds the size limit.");
    const chunks = [];
    let total = 0;
    const chunk = Buffer.alloc(64 * 1024);
    for (; ; ) {
      const read = fs4.readSync(fd, chunk, 0, chunk.length, null);
      if (read === 0) break;
      total += read;
      if (total > maxBytes) return fail("too-large", "File exceeds the size limit.");
      chunks.push(Buffer.from(chunk.subarray(0, read)));
    }
    return { path: resolved.path, content: Buffer.concat(chunks, total).toString("utf8") };
  } catch {
    return fail("fs-error", "Could not read file.");
  } finally {
    fs4.closeSync(fd);
  }
};

// src/skill-scripts/shared/workspace-configuration.ts
var path3 = __toESM(require("path"));

// node_modules/js-yaml/dist/js-yaml.mjs
var NOT_RESOLVED = /* @__PURE__ */ Symbol("NOT_RESOLVED");
function defineScalarTag(tagName, options) {
  return {
    tagName,
    nodeKind: "scalar",
    implicit: options.implicit ?? false,
    matchByTagPrefix: options.matchByTagPrefix ?? false,
    implicitFirstChars: options.implicitFirstChars ?? null,
    resolve: options.resolve,
    identify: options.identify,
    represent: options.represent ?? ((data) => String(data)),
    representTagName: options.representTagName ?? (() => tagName)
  };
}
function defineSequenceTag(tagName, options) {
  const carrierIsResult = options.finalize === void 0;
  return {
    tagName,
    nodeKind: "sequence",
    implicit: false,
    matchByTagPrefix: options.matchByTagPrefix ?? false,
    create: options.create,
    addItem: options.addItem,
    finalize: options.finalize ?? ((carrier) => carrier),
    carrierIsResult,
    identify: options.identify,
    represent: options.represent ?? ((data) => data),
    representTagName: options.representTagName ?? (() => tagName)
  };
}
function defineMappingTag(tagName, options) {
  const carrierIsResult = options.finalize === void 0;
  return {
    tagName,
    nodeKind: "mapping",
    implicit: false,
    matchByTagPrefix: options.matchByTagPrefix ?? false,
    create: options.create,
    addPair: options.addPair,
    has: options.has,
    keys: options.keys,
    get: options.get,
    finalize: options.finalize ?? ((carrier) => carrier),
    carrierIsResult,
    identify: options.identify,
    represent: options.represent ?? ((data) => data),
    representTagName: options.representTagName ?? (() => tagName)
  };
}
var strTag = defineScalarTag("tag:yaml.org,2002:str", {
  resolve: (source) => source,
  identify: (data) => typeof data === "string"
});
var NULL_VALUES$1 = [
  "",
  "~",
  "null",
  "Null",
  "NULL"
];
var nullCoreTag = defineScalarTag("tag:yaml.org,2002:null", {
  implicit: true,
  implicitFirstChars: [
    "",
    "~",
    "n",
    "N"
  ],
  resolve: (source) => {
    if (NULL_VALUES$1.indexOf(source) !== -1) return null;
    return NOT_RESOLVED;
  },
  identify: (object) => object === null,
  represent: () => "null"
});
var nullJsonTag = defineScalarTag("tag:yaml.org,2002:null", {
  implicit: true,
  implicitFirstChars: ["n"],
  resolve: (source, isExplicit) => {
    if (source === "null" || isExplicit && source === "") return null;
    return NOT_RESOLVED;
  },
  identify: (object) => object === null,
  represent: () => "null"
});
var NULL_VALUES = [
  "",
  "~",
  "null",
  "Null",
  "NULL"
];
var nullYaml11Tag = defineScalarTag("tag:yaml.org,2002:null", {
  implicit: true,
  implicitFirstChars: [
    "",
    "~",
    "n",
    "N"
  ],
  resolve: (source) => {
    if (NULL_VALUES.indexOf(source) !== -1) return null;
    return NOT_RESOLVED;
  },
  identify: (object) => object === null,
  represent: () => "null"
});
var TRUE_VALUES$2 = [
  "true",
  "True",
  "TRUE"
];
var FALSE_VALUES$2 = [
  "false",
  "False",
  "FALSE"
];
var boolCoreTag = defineScalarTag("tag:yaml.org,2002:bool", {
  implicit: true,
  implicitFirstChars: [
    "t",
    "T",
    "f",
    "F"
  ],
  resolve: (source) => {
    if (TRUE_VALUES$2.indexOf(source) !== -1) return true;
    if (FALSE_VALUES$2.indexOf(source) !== -1) return false;
    return NOT_RESOLVED;
  },
  identify: (object) => Object.prototype.toString.call(object) === "[object Boolean]",
  represent: (object) => object ? "true" : "false"
});
var TRUE_VALUES$1 = ["true"];
var FALSE_VALUES$1 = ["false"];
var boolJsonTag = defineScalarTag("tag:yaml.org,2002:bool", {
  implicit: true,
  implicitFirstChars: ["t", "f"],
  resolve: (source) => {
    if (TRUE_VALUES$1.indexOf(source) !== -1) return true;
    if (FALSE_VALUES$1.indexOf(source) !== -1) return false;
    return NOT_RESOLVED;
  },
  identify: (object) => Object.prototype.toString.call(object) === "[object Boolean]",
  represent: (object) => object ? "true" : "false"
});
var TRUE_VALUES = [
  "true",
  "True",
  "TRUE",
  "y",
  "Y",
  "yes",
  "Yes",
  "YES",
  "on",
  "On",
  "ON"
];
var FALSE_VALUES = [
  "false",
  "False",
  "FALSE",
  "n",
  "N",
  "no",
  "No",
  "NO",
  "off",
  "Off",
  "OFF"
];
var boolYaml11Tag = defineScalarTag("tag:yaml.org,2002:bool", {
  implicit: true,
  implicitFirstChars: [
    "y",
    "Y",
    "n",
    "N",
    "t",
    "T",
    "f",
    "F",
    "o",
    "O"
  ],
  resolve: (source) => {
    if (TRUE_VALUES.indexOf(source) !== -1) return true;
    if (FALSE_VALUES.indexOf(source) !== -1) return false;
    return NOT_RESOLVED;
  },
  identify: (object) => Object.prototype.toString.call(object) === "[object Boolean]",
  represent: (object) => object ? "true" : "false"
});
var YAML_INTEGER_IMPLICIT_PATTERN$1 = /* @__PURE__ */ new RegExp("^(?:0o[0-7]+|0x[0-9a-fA-F]+|[-+]?[0-9]+)$");
var YAML_INTEGER_EXPLICIT_PATTERN$1 = /* @__PURE__ */ new RegExp("^(?:[-+]?0b[0-1]+|[-+]?0o[0-7]+|[-+]?0x[0-9a-fA-F]+|[-+]?[0-9]+)$");
function parseYamlInteger$2(source) {
  let value = source;
  let sign = 1;
  if (value[0] === "-" || value[0] === "+") {
    if (value[0] === "-") sign = -1;
    value = value.slice(1);
  }
  if (value.startsWith("0b")) return sign * parseInt(value.slice(2), 2);
  if (value.startsWith("0o")) return sign * parseInt(value.slice(2), 8);
  if (value.startsWith("0x")) return sign * parseInt(value.slice(2), 16);
  return sign * parseInt(value, 10);
}
function resolveYamlInteger$2(source, isExplicit) {
  if (isExplicit) {
    if (!YAML_INTEGER_EXPLICIT_PATTERN$1.test(source)) return NOT_RESOLVED;
  } else if (!YAML_INTEGER_IMPLICIT_PATTERN$1.test(source)) return NOT_RESOLVED;
  const result = parseYamlInteger$2(source);
  return Number.isFinite(result) ? result : NOT_RESOLVED;
}
var intCoreTag = defineScalarTag("tag:yaml.org,2002:int", {
  implicit: true,
  implicitFirstChars: [
    "-",
    "+",
    ..."0123456789"
  ],
  resolve: resolveYamlInteger$2,
  identify: (object) => Number.isInteger(object) && !Object.is(object, -0) && object.toString(10).indexOf("e") < 0,
  represent: (object) => object.toString(10)
});
var YAML_INTEGER_IMPLICIT_PATTERN = /* @__PURE__ */ new RegExp("^-?(?:0|[1-9][0-9]*)$");
var YAML_INTEGER_EXPLICIT_PATTERN = /* @__PURE__ */ new RegExp("^(?:[-+]?0b[0-1]+|[-+]?0o[0-7]+|[-+]?0x[0-9a-fA-F]+|[-+]?[0-9]+)$");
function parseYamlInteger$1(source) {
  let value = source;
  let sign = 1;
  if (value[0] === "-" || value[0] === "+") {
    if (value[0] === "-") sign = -1;
    value = value.slice(1);
  }
  if (value.startsWith("0b")) return sign * parseInt(value.slice(2), 2);
  if (value.startsWith("0o")) return sign * parseInt(value.slice(2), 8);
  if (value.startsWith("0x")) return sign * parseInt(value.slice(2), 16);
  return sign * parseInt(value, 10);
}
function resolveYamlInteger$1(source, isExplicit) {
  if (isExplicit) {
    if (!YAML_INTEGER_EXPLICIT_PATTERN.test(source)) return NOT_RESOLVED;
  } else if (!YAML_INTEGER_IMPLICIT_PATTERN.test(source)) return NOT_RESOLVED;
  const result = parseYamlInteger$1(source);
  return Number.isFinite(result) ? result : NOT_RESOLVED;
}
var intJsonTag = defineScalarTag("tag:yaml.org,2002:int", {
  implicit: true,
  implicitFirstChars: ["-", ..."0123456789"],
  resolve: resolveYamlInteger$1,
  identify: (object) => Number.isInteger(object) && !Object.is(object, -0) && object.toString(10).indexOf("e") < 0,
  represent: (object) => object.toString(10)
});
var YAML_INTEGER_PATTERN = /* @__PURE__ */ new RegExp("^(?:[-+]?0b[0-1_]+|[-+]?0[0-7_]+|[-+]?0x[0-9a-fA-F_]+|[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+|[-+]?(?:0|[1-9][0-9_]*))$");
function parseYamlInteger(source) {
  let value = source.replace(/_/g, "");
  let sign = 1;
  if (value[0] === "-" || value[0] === "+") {
    if (value[0] === "-") sign = -1;
    value = value.slice(1);
  }
  if (value.startsWith("0b")) return sign * parseInt(value.slice(2), 2);
  if (value.startsWith("0x")) return sign * parseInt(value.slice(2), 16);
  if (value.includes(":")) {
    let result = 0;
    for (const part of value.split(":")) result = result * 60 + Number(part);
    return sign * result;
  }
  if (value !== "0" && value[0] === "0") return sign * parseInt(value, 8);
  return sign * parseInt(value, 10);
}
function resolveYamlInteger(source) {
  if (!YAML_INTEGER_PATTERN.test(source)) return NOT_RESOLVED;
  const result = parseYamlInteger(source);
  return Number.isFinite(result) ? result : NOT_RESOLVED;
}
var intYaml11Tag = defineScalarTag("tag:yaml.org,2002:int", {
  implicit: true,
  implicitFirstChars: [
    "-",
    "+",
    ..."0123456789"
  ],
  resolve: resolveYamlInteger,
  identify: (object) => Number.isInteger(object) && !Object.is(object, -0) && object.toString(10).indexOf("e") < 0,
  represent: (object) => object.toString(10)
});
var YAML_FLOAT_PATTERN$1 = /* @__PURE__ */ new RegExp("^(?:[-+]?[0-9]+(?:\\.[0-9]*)?(?:[eE][-+]?[0-9]+)?|[-+]?\\.[0-9]+(?:[eE][-+]?[0-9]+)?|[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$");
var YAML_FLOAT_SPECIAL_PATTERN$1 = /* @__PURE__ */ new RegExp("^(?:[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$");
function resolveYamlFloat$2(source) {
  if (!YAML_FLOAT_PATTERN$1.test(source)) return NOT_RESOLVED;
  let value = source.toLowerCase();
  const sign = value[0] === "-" ? -1 : 1;
  if ("+-".includes(value[0])) value = value.slice(1);
  if (value === ".inf") return sign === 1 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
  if (value === ".nan") return NaN;
  const result = sign * parseFloat(value);
  if (Number.isFinite(result) || YAML_FLOAT_SPECIAL_PATTERN$1.test(source)) return result;
  return NOT_RESOLVED;
}
function representYamlFloat$2(object) {
  if (isNaN(object)) return ".nan";
  if (object === Number.POSITIVE_INFINITY) return ".inf";
  if (object === Number.NEGATIVE_INFINITY) return "-.inf";
  if (Object.is(object, -0)) return "-0.0";
  const result = object.toString(10);
  return /^[-+]?[0-9]+e/.test(result) ? result.replace("e", ".e") : result;
}
var floatCoreTag = defineScalarTag("tag:yaml.org,2002:float", {
  implicit: true,
  implicitFirstChars: [
    "-",
    "+",
    ".",
    ..."0123456789"
  ],
  resolve: resolveYamlFloat$2,
  identify: (object) => typeof object === "number" && (!Number.isInteger(object) || Object.is(object, -0) || object.toString(10).indexOf("e") >= 0),
  represent: representYamlFloat$2
});
var YAML_FLOAT_IMPLICIT_PATTERN = /* @__PURE__ */ new RegExp("^-?(?:0|[1-9][0-9]*)(?:\\.[0-9]*)?(?:[eE][-+]?[0-9]+)?$");
var YAML_FLOAT_EXPLICIT_PATTERN = /* @__PURE__ */ new RegExp("^(?:[-+]?[0-9]+(?:\\.[0-9]*)?(?:[eE][-+]?[0-9]+)?|[-+]?\\.[0-9]+(?:[eE][-+]?[0-9]+)?|[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$");
function resolveYamlFloat$1(source, isExplicit) {
  if (isExplicit) {
    if (!YAML_FLOAT_EXPLICIT_PATTERN.test(source)) return NOT_RESOLVED;
    let value = source.toLowerCase();
    const sign = value[0] === "-" ? -1 : 1;
    if ("+-".includes(value[0])) value = value.slice(1);
    if (value === ".inf") return sign === 1 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
    if (value === ".nan") return NaN;
    const result2 = sign * parseFloat(value);
    return Number.isFinite(result2) ? result2 : NOT_RESOLVED;
  }
  if (!YAML_FLOAT_IMPLICIT_PATTERN.test(source)) return NOT_RESOLVED;
  const result = Number(source);
  if (Number.isFinite(result)) return result;
  return NOT_RESOLVED;
}
function representYamlFloat$1(object) {
  if (isNaN(object)) return ".nan";
  if (object === Number.POSITIVE_INFINITY) return ".inf";
  if (object === Number.NEGATIVE_INFINITY) return "-.inf";
  if (Object.is(object, -0)) return "-0.0";
  const result = object.toString(10);
  return /^[-+]?[0-9]+e/.test(result) ? result.replace("e", ".e") : result;
}
var floatJsonTag = defineScalarTag("tag:yaml.org,2002:float", {
  implicit: true,
  implicitFirstChars: ["-", ..."0123456789"],
  resolve: resolveYamlFloat$1,
  identify: (object) => typeof object === "number" && (!Number.isInteger(object) || Object.is(object, -0) || object.toString(10).indexOf("e") >= 0),
  represent: representYamlFloat$1
});
var YAML_FLOAT_PATTERN = /* @__PURE__ */ new RegExp("^(?:[-+]?(?:(?:[0-9][0-9_]*)?\\.[0-9_]*)(?:[eE][-+][0-9]+)?|[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\\.[0-9_]*|[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$");
var YAML_FLOAT_SPECIAL_PATTERN = /* @__PURE__ */ new RegExp("^(?:[-+]?\\.(?:inf|Inf|INF)|\\.(?:nan|NaN|NAN))$");
function resolveYamlFloat(source) {
  if (!YAML_FLOAT_PATTERN.test(source)) return NOT_RESOLVED;
  let value = source.toLowerCase().replace(/_/g, "");
  const sign = value[0] === "-" ? -1 : 1;
  if ("+-".includes(value[0])) value = value.slice(1);
  if (value === ".inf") return sign === 1 ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY;
  if (value === ".nan") return NaN;
  let result = 0;
  if (value.includes(":")) {
    for (const part of value.split(":")) result = result * 60 + Number(part);
    result *= sign;
  } else result = sign * parseFloat(value);
  if (Number.isFinite(result) || YAML_FLOAT_SPECIAL_PATTERN.test(source)) return result;
  return NOT_RESOLVED;
}
function representYamlFloat(object) {
  if (isNaN(object)) return ".nan";
  if (object === Number.POSITIVE_INFINITY) return ".inf";
  if (object === Number.NEGATIVE_INFINITY) return "-.inf";
  if (Object.is(object, -0)) return "-0.0";
  const result = object.toString(10);
  return /^[-+]?[0-9]+e/.test(result) ? result.replace("e", ".e") : result;
}
var floatYaml11Tag = defineScalarTag("tag:yaml.org,2002:float", {
  implicit: true,
  implicitFirstChars: [
    "-",
    "+",
    ".",
    ..."0123456789"
  ],
  resolve: resolveYamlFloat,
  identify: (object) => typeof object === "number" && (!Number.isInteger(object) || Object.is(object, -0) || object.toString(10).indexOf("e") >= 0),
  represent: representYamlFloat
});
var mergeTag = defineScalarTag("tag:yaml.org,2002:merge", {
  implicit: true,
  implicitFirstChars: ["<"],
  resolve: (source, isExplicit) => {
    if (source === "<<" || isExplicit && source === "") return "<<";
    return NOT_RESOLVED;
  },
  identify: () => false
});
var BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;
function resolveYamlBinary(source) {
  const input = source.replace(/\s/g, "");
  if (input.length % 4 !== 0 || !BASE64_PATTERN.test(input)) return NOT_RESOLVED;
  const binary = atob(input);
  const result = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) result[index] = binary.charCodeAt(index);
  return result;
}
function representYamlBinary(object) {
  let binary = "";
  for (let index = 0; index < object.length; index++) binary += String.fromCharCode(object[index]);
  return btoa(binary);
}
var binaryTag = defineScalarTag("tag:yaml.org,2002:binary", {
  resolve: resolveYamlBinary,
  identify: (object) => Object.prototype.toString.call(object) === "[object Uint8Array]",
  represent: representYamlBinary
});
var YAML_DATE_REGEXP = /* @__PURE__ */ new RegExp("^([0-9][0-9][0-9][0-9])-([0-9][0-9])-([0-9][0-9])$");
var YAML_TIMESTAMP_REGEXP = /* @__PURE__ */ new RegExp("^([0-9][0-9][0-9][0-9])-([0-9][0-9]?)-([0-9][0-9]?)(?:[Tt]|[ \\t]+)([0-9][0-9]?):([0-9][0-9]):([0-9][0-9])(?:\\.([0-9]*))?(?:[ \\t]*(Z|([-+])([0-9][0-9]?)(?::([0-9][0-9]))?))?$");
function makeUtcDate(year, month, day, hour = 0, minute = 0, second = 0, fraction = 0) {
  const date = new Date(Date.UTC(year, month, day, hour, minute, second, fraction));
  date.setUTCFullYear(year, month, day);
  return date;
}
function resolveYamlTimestamp(source) {
  let match = YAML_DATE_REGEXP.exec(source);
  if (match === null) match = YAML_TIMESTAMP_REGEXP.exec(source);
  if (match === null) return NOT_RESOLVED;
  const year = +match[1];
  const month = +match[2] - 1;
  const day = +match[3];
  if (!match[4]) {
    const date2 = makeUtcDate(year, month, day);
    if (date2.getUTCFullYear() !== year || date2.getUTCMonth() !== month || date2.getUTCDate() !== day) return NOT_RESOLVED;
    return date2;
  }
  const hour = +match[4];
  const minute = +match[5];
  const second = +match[6];
  let fraction = 0;
  if (hour > 23 || minute > 59 || second > 59) return NOT_RESOLVED;
  if (match[7]) {
    let value = match[7].slice(0, 3);
    while (value.length < 3) value += "0";
    fraction = +value;
  }
  const date = makeUtcDate(year, month, day, hour, minute, second, fraction);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) return NOT_RESOLVED;
  if (match[9]) {
    const offsetHour = +match[10];
    const offsetMinute = +(match[11] || 0);
    if (offsetHour > 23 || offsetMinute > 59) return NOT_RESOLVED;
    const offset = (offsetHour * 60 + offsetMinute) * 6e4;
    date.setTime(date.getTime() - (match[9] === "-" ? -offset : offset));
  }
  return date;
}
var timestampTag = defineScalarTag("tag:yaml.org,2002:timestamp", {
  implicit: true,
  implicitFirstChars: [..."0123456789"],
  resolve: resolveYamlTimestamp,
  identify: (object) => object instanceof Date,
  represent: (object) => object.toISOString()
});
var seqTag = defineSequenceTag("tag:yaml.org,2002:seq", {
  create: () => [],
  addItem: (container, item) => {
    container.push(item);
  },
  identify: Array.isArray
});
function isPlainObject(data) {
  if (data === null || typeof data !== "object" || Array.isArray(data)) return false;
  const prototype = Object.getPrototypeOf(data);
  return prototype === null || prototype === Object.prototype;
}
function pick(object, keys) {
  const result = {};
  for (const key of keys) if (object[key] !== void 0) result[key] = object[key];
  return result;
}
var omapTag = defineSequenceTag("tag:yaml.org,2002:omap", {
  create: () => ({
    list: [],
    seen: /* @__PURE__ */ new Set()
  }),
  addItem: (carrier, item) => {
    let key;
    if (item instanceof Map) {
      if (item.size !== 1) return "cannot resolve an ordered map item";
      key = item.keys().next().value;
    } else if (isPlainObject(item)) {
      const itemKeys = Object.keys(item);
      if (itemKeys.length !== 1) return "cannot resolve an ordered map item";
      key = itemKeys[0];
    } else return "cannot resolve an ordered map item";
    if (carrier.seen.has(key)) return "duplicate key in ordered map";
    carrier.seen.add(key);
    carrier.list.push(item);
    return "";
  },
  finalize: (carrier) => carrier.list,
  identify: () => false
});
var pairsTag = defineSequenceTag("tag:yaml.org,2002:pairs", {
  create: () => [],
  addItem: (container, item) => {
    if (item instanceof Map) {
      if (item.size !== 1) return "cannot resolve a pairs item";
      container.push(item.entries().next().value);
      return "";
    }
    if (Object.prototype.toString.call(item) !== "[object Object]") return "cannot resolve a pairs item";
    const object = item;
    const keys = Object.keys(object);
    if (keys.length !== 1) return "cannot resolve a pairs item";
    container.push([keys[0], object[keys[0]]]);
    return "";
  },
  identify: () => false
});
var mapTag = defineMappingTag("tag:yaml.org,2002:map", {
  create: () => ({}),
  identify: isPlainObject,
  represent: (o) => {
    const map = /* @__PURE__ */ new Map();
    for (const key of Object.keys(o)) map.set(key, o[key]);
    return map;
  },
  addPair: (container, key, value) => {
    if (key !== null && typeof key === "object") return "object-based map does not support complex keys";
    const normalizedKey = String(key);
    if (normalizedKey === "__proto__") Object.defineProperty(container, normalizedKey, {
      value,
      enumerable: true,
      configurable: true,
      writable: true
    });
    else container[normalizedKey] = value;
    return "";
  },
  has: (container, key) => {
    if (key !== null && typeof key === "object") return false;
    return Object.prototype.hasOwnProperty.call(container, String(key));
  },
  keys: (container) => Object.keys(container),
  get: (container, key) => {
    const normalizedKey = String(key);
    if (!Object.prototype.hasOwnProperty.call(container, normalizedKey)) return null;
    return container[normalizedKey];
  }
});
var setTag = defineMappingTag("tag:yaml.org,2002:set", {
  create: () => /* @__PURE__ */ new Set(),
  identify: (data) => data instanceof Set,
  represent: (data) => {
    const map = /* @__PURE__ */ new Map();
    for (const key of data) map.set(key, null);
    return map;
  },
  addPair: (container, key, value) => {
    if (value !== null) return "cannot resolve a set item";
    container.add(key);
    return "";
  },
  has: (container, key) => container.has(key),
  keys: (container) => container.keys(),
  get: () => null
});
function createTagDefinitionMap() {
  return {
    scalar: /* @__PURE__ */ Object.create(null),
    sequence: /* @__PURE__ */ Object.create(null),
    mapping: /* @__PURE__ */ Object.create(null)
  };
}
function createTagDefinitionListMap() {
  return {
    scalar: [],
    sequence: [],
    mapping: []
  };
}
function compileTags(tags) {
  const result = [];
  for (const tag of tags) {
    let index = result.length;
    for (let previousIndex = 0; previousIndex < result.length; previousIndex++) {
      const previous = result[previousIndex];
      if (previous.nodeKind === tag.nodeKind && previous.tagName === tag.tagName && previous.matchByTagPrefix === tag.matchByTagPrefix) {
        index = previousIndex;
        break;
      }
    }
    result[index] = tag;
  }
  return result;
}
var Schema = class Schema2 {
  tags;
  /** @internal */
  implicitScalarTags;
  /**
  * Dispatch implicit scalar resolvers by `source.charAt(0)`. Each bucket holds
  * the resolvers that may match that key, in schema order; a key absent from
  * the map uses
  * {@link Schema.implicitScalarAnyFirstChar}
  * (resolvers that declared no first-char constraint, so they apply to any
  * first character).
  */
  implicitScalarByFirstChar;
  implicitScalarAnyFirstChar;
  /**
  * The default scalar tag (`!!str`), resolved once so the composer's fallback
  * for unresolved plain scalars avoids a keyed lookup per scalar.
  *
  * @internal
  */
  defaultScalarTag;
  /**
  * The default container tags (`!!seq` / `!!map`), used by the dumper: when a
  * value is identified by its default tag, the tag is implicit and not
  * printed. Undefined if the schema does not define them (then such values
  * can't be dumped).
  *
  * @internal
  */
  defaultSequenceTag;
  /** @internal */
  defaultMappingTag;
  exact;
  prefix;
  constructor(tags) {
    const compiledTags = compileTags(tags);
    const implicitScalarTags = [];
    const exact = createTagDefinitionMap();
    const prefix = createTagDefinitionListMap();
    for (const tag of compiledTags) {
      if (tag.nodeKind === "scalar" && tag.implicit) {
        if (tag.matchByTagPrefix) throw new Error("Implicit scalar tags cannot match by tag prefix");
        implicitScalarTags.push(tag);
      }
      switch (tag.nodeKind) {
        case "scalar":
          if (tag.matchByTagPrefix) prefix.scalar.push(tag);
          else exact.scalar[tag.tagName] = tag;
          break;
        case "sequence":
          if (tag.matchByTagPrefix) prefix.sequence.push(tag);
          else exact.sequence[tag.tagName] = tag;
          break;
        case "mapping":
          if (tag.matchByTagPrefix) prefix.mapping.push(tag);
          else exact.mapping[tag.tagName] = tag;
          break;
      }
    }
    const implicitScalarAnyFirstChar = implicitScalarTags.filter((tag) => tag.implicitFirstChars === null);
    const keys = /* @__PURE__ */ new Set();
    for (const tag of implicitScalarTags) if (tag.implicitFirstChars !== null) for (const key of tag.implicitFirstChars) keys.add(key);
    const implicitScalarByFirstChar = /* @__PURE__ */ new Map();
    for (const key of keys) implicitScalarByFirstChar.set(key, implicitScalarTags.filter((tag) => tag.implicitFirstChars === null || tag.implicitFirstChars.indexOf(key) !== -1));
    const defaultScalarTag = exact.scalar["tag:yaml.org,2002:str"];
    if (!defaultScalarTag) throw new Error("schema does not define the default scalar tag (tag:yaml.org,2002:str)");
    this.tags = compiledTags;
    this.implicitScalarTags = implicitScalarTags;
    this.implicitScalarByFirstChar = implicitScalarByFirstChar;
    this.implicitScalarAnyFirstChar = implicitScalarAnyFirstChar;
    this.defaultScalarTag = defaultScalarTag;
    this.defaultSequenceTag = exact.sequence["tag:yaml.org,2002:seq"];
    this.defaultMappingTag = exact.mapping["tag:yaml.org,2002:map"];
    this.exact = exact;
    this.prefix = prefix;
  }
  /** @internal */
  lookupScalarTag(tagName) {
    const exactTag = this.exact.scalar[tagName];
    if (exactTag) return exactTag;
    for (const tag of this.prefix.scalar) if (tagName.startsWith(tag.tagName)) return tag;
  }
  /** @internal */
  lookupSequenceTag(tagName) {
    const exactTag = this.exact.sequence[tagName];
    if (exactTag) return exactTag;
    for (const tag of this.prefix.sequence) if (tagName.startsWith(tag.tagName)) return tag;
  }
  /** @internal */
  lookupMappingTag(tagName) {
    const exactTag = this.exact.mapping[tagName];
    if (exactTag) return exactTag;
    for (const tag of this.prefix.mapping) if (tagName.startsWith(tag.tagName)) return tag;
  }
  /** @internal */
  resolveImplicitScalarTag(source) {
    const candidates = this.implicitScalarByFirstChar.get(source.charAt(0)) ?? this.implicitScalarAnyFirstChar;
    for (const tag2 of candidates) {
      const value = tag2.resolve(source, false, tag2.tagName);
      if (value !== NOT_RESOLVED) return {
        value,
        tag: tag2
      };
    }
    const tag = this.defaultScalarTag;
    return {
      value: tag.resolve(source, false, tag.tagName),
      tag
    };
  }
  /**
  * Creates a new schema with the specified tags added. If a tag already
  * exists, it is replaced by the specified tag.
  *
  * @example
  *
  * ```javascript
  * import { CORE_SCHEMA, mergeTag, realMapTag } from 'js-yaml'
  *
  * const schema = CORE_SCHEMA.withTags(mergeTag, realMapTag)
  * ```
  */
  withTags(...tags) {
    let flatTags = [];
    for (const tag of tags) flatTags = flatTags.concat(tag);
    return new Schema2([...this.tags, ...flatTags]);
  }
};
var FAILSAFE_SCHEMA = new Schema([
  strTag,
  seqTag,
  mapTag
]);
var JSON_SCHEMA = new Schema([
  ...FAILSAFE_SCHEMA.tags,
  nullJsonTag,
  boolJsonTag,
  intJsonTag,
  floatJsonTag
]);
var CORE_SCHEMA = new Schema([
  ...FAILSAFE_SCHEMA.tags,
  nullCoreTag,
  boolCoreTag,
  intCoreTag,
  floatCoreTag
]);
var YAML11_SCHEMA = new Schema([
  ...FAILSAFE_SCHEMA.tags,
  nullYaml11Tag,
  boolYaml11Tag,
  intYaml11Tag,
  floatYaml11Tag,
  timestampTag,
  mergeTag,
  binaryTag,
  omapTag,
  pairsTag,
  setTag
]);
var DUMP_SCHEMA = YAML11_SCHEMA.withTags({
  ...intYaml11Tag,
  resolve: (source, isExplicit, tagName) => {
    const result = intYaml11Tag.resolve(source, isExplicit, tagName);
    return result === NOT_RESOLVED ? intCoreTag.resolve(source, isExplicit, tagName) : result;
  }
}, {
  ...floatYaml11Tag,
  resolve: (source, isExplicit, tagName) => {
    const result = floatYaml11Tag.resolve(source, isExplicit, tagName);
    return result === NOT_RESOLVED ? floatCoreTag.resolve(source, isExplicit, tagName) : result;
  }
});
var realMapTag = defineMappingTag("tag:yaml.org,2002:map", {
  create: () => /* @__PURE__ */ new Map(),
  addPair: (container, key, value) => {
    container.set(key, value);
    return "";
  },
  has: (container, key) => container.has(key),
  keys: (container) => container.keys(),
  get: (container, key) => container.get(key),
  identify: (data) => data instanceof Map || isPlainObject(data),
  represent: (data) => {
    if (data instanceof Map) return data;
    const map = /* @__PURE__ */ new Map();
    const obj = data;
    for (const key of Object.keys(obj)) map.set(key, obj[key]);
    return map;
  }
});
function normalizeKey(key) {
  if (Array.isArray(key)) {
    const array = Array.prototype.slice.call(key);
    for (let index = 0; index < array.length; index++) {
      if (Array.isArray(array[index])) return null;
      if (typeof array[index] === "object" && Object.prototype.toString.call(array[index]) === "[object Object]") array[index] = "[object Object]";
    }
    return String(array);
  }
  if (typeof key === "object" && Object.prototype.toString.call(key) === "[object Object]") return "[object Object]";
  return String(key);
}
var legacyMapTag = defineMappingTag("tag:yaml.org,2002:map", {
  create: () => ({}),
  identify: isPlainObject,
  represent: (o) => {
    const map = /* @__PURE__ */ new Map();
    for (const key of Object.keys(o)) map.set(key, o[key]);
    return map;
  },
  addPair: (container, key, value) => {
    const normalizedKey = normalizeKey(key);
    if (normalizedKey === null) return "nested arrays are not supported inside keys";
    if (normalizedKey === "__proto__") Object.defineProperty(container, normalizedKey, {
      value,
      enumerable: true,
      configurable: true,
      writable: true
    });
    else container[normalizedKey] = value;
    return "";
  },
  has: (container, key) => {
    const normalizedKey = normalizeKey(key);
    return normalizedKey !== null && Object.prototype.hasOwnProperty.call(container, normalizedKey);
  },
  keys: (container) => Object.keys(container),
  get: (container, key) => {
    const normalizedKey = String(key);
    if (!Object.prototype.hasOwnProperty.call(container, normalizedKey)) return null;
    return container[normalizedKey];
  }
});
var DEFAULT_SNIPPET_OPTIONS = {
  maxLength: 79,
  indent: 1,
  linesBefore: 3,
  linesAfter: 2
};
function getLine(buffer, lineStart, lineEnd, position, maxLineLength) {
  let head = "";
  let tail = "";
  const maxHalfLength = Math.floor(maxLineLength / 2) - 1;
  if (position - lineStart > maxHalfLength) {
    head = " ... ";
    lineStart = position - maxHalfLength + head.length;
  }
  if (lineEnd - position > maxHalfLength) {
    tail = " ...";
    lineEnd = position + maxHalfLength - tail.length;
  }
  return {
    str: head + buffer.slice(lineStart, lineEnd).replace(/\t/g, "\u2192") + tail,
    pos: position - lineStart + head.length
  };
}
function padStart(string, max) {
  return " ".repeat(Math.max(max - string.length, 0)) + string;
}
function makeSnippet(mark, options) {
  if (!mark.buffer) return null;
  const opts = {
    ...DEFAULT_SNIPPET_OPTIONS,
    ...options
  };
  const re = /\r?\n|\r|\0/g;
  const lineStarts = [0];
  const lineEnds = [];
  let match;
  let foundLineNo = -1;
  while (match = re.exec(mark.buffer)) {
    lineEnds.push(match.index);
    lineStarts.push(match.index + match[0].length);
    if (mark.position <= match.index && foundLineNo < 0) foundLineNo = lineStarts.length - 2;
  }
  if (foundLineNo < 0) foundLineNo = lineStarts.length - 1;
  let result = "";
  const lineNoLength = Math.min(mark.line + opts.linesAfter, lineEnds.length).toString().length;
  const maxLineLength = opts.maxLength - (opts.indent + lineNoLength + 3);
  for (let i = 1; i <= opts.linesBefore; i++) {
    if (foundLineNo - i < 0) break;
    const line2 = getLine(mark.buffer, lineStarts[foundLineNo - i], lineEnds[foundLineNo - i], mark.position - (lineStarts[foundLineNo] - lineStarts[foundLineNo - i]), maxLineLength);
    result = `${" ".repeat(opts.indent)}${padStart((mark.line - i + 1).toString(), lineNoLength)} | ${line2.str}
${result}`;
  }
  const line = getLine(mark.buffer, lineStarts[foundLineNo], lineEnds[foundLineNo], mark.position, maxLineLength);
  result += `${" ".repeat(opts.indent)}${padStart((mark.line + 1).toString(), lineNoLength)} | ${line.str}
`;
  result += `${"-".repeat(opts.indent + lineNoLength + 3 + line.pos)}^
`;
  for (let i = 1; i <= opts.linesAfter; i++) {
    if (foundLineNo + i >= lineEnds.length) break;
    const line2 = getLine(mark.buffer, lineStarts[foundLineNo + i], lineEnds[foundLineNo + i], mark.position - (lineStarts[foundLineNo] - lineStarts[foundLineNo + i]), maxLineLength);
    result += `${" ".repeat(opts.indent)}${padStart((mark.line + i + 1).toString(), lineNoLength)} | ${line2.str}
`;
  }
  return result.replace(/\n$/, "");
}
function formatError(exception, compact) {
  let where = "";
  if (!exception.mark) return exception.reason;
  if (exception.mark.name) where += `in "${exception.mark.name}" `;
  where += `(${exception.mark.line + 1}:${exception.mark.column + 1})`;
  if (!compact && exception.mark.snippet) where += `

${exception.mark.snippet}`;
  return `${exception.reason} ${where}`;
}
var YAMLException = class YAMLException2 extends Error {
  reason;
  mark;
  /**
  * Optional `mark` contains source snippet data. Usually, use
  * {@link YAMLException.throwAt} instead of passing it directly.
  */
  constructor(reason, mark) {
    super();
    this.name = "YAMLException";
    this.reason = reason;
    this.mark = mark;
    this.message = formatError(this, false);
    if (Error.captureStackTrace) Error.captureStackTrace(this, this.constructor);
  }
  /**
  * Returns the formatted error, omitting the source snippet in compact mode.
  */
  toString(compact) {
    return `${this.name}: ${formatError(this, compact)}`;
  }
  /**
  * Builds a YAMLException with a source snippet and throws it. `source` is
  * the raw input text; `position` is an offset into it.
  */
  static throwAt(source, position, message, filename = "") {
    let line = 0;
    let lineStart = 0;
    for (let index = 0; index < position; index++) {
      const ch = source.charCodeAt(index);
      if (ch === 10) {
        line++;
        lineStart = index + 1;
      } else if (ch === 13) {
        line++;
        if (source.charCodeAt(index + 1) === 10) index++;
        lineStart = index + 1;
      }
    }
    const mark = {
      name: filename,
      buffer: source,
      position,
      line,
      column: position - lineStart
    };
    mark.snippet = makeSnippet(mark);
    throw new YAMLException2(message, mark);
  }
};
var EVENT_ID = {
  DOCUMENT: 1,
  SEQUENCE: 2,
  MAPPING: 3,
  SCALAR: 4,
  ALIAS: 5,
  POP: 6
};
var SCALAR_STYLE = {
  PLAIN: 1,
  SINGLE_QUOTED: 2,
  DOUBLE_QUOTED: 3,
  LITERAL_BLOCK: 4,
  FOLDED_BLOCK: 5
};
var COLLECTION_STYLE = {
  BLOCK: 1,
  FLOW: 2
};
var CHOMPING_MODE = {
  CLIP: 1,
  STRIP: 2,
  KEEP: 3
};
var NO_RANGE$3 = -1;
function simpleEscapeSequence(c) {
  switch (c) {
    case 48:
      return "\0";
    case 97:
      return "\x07";
    case 98:
      return "\b";
    case 116:
      return "	";
    case 9:
      return "	";
    case 110:
      return "\n";
    case 118:
      return "\v";
    case 102:
      return "\f";
    case 114:
      return "\r";
    case 101:
      return "\x1B";
    case 32:
      return " ";
    case 34:
      return '"';
    case 47:
      return "/";
    case 92:
      return "\\";
    case 78:
      return "\x85";
    case 95:
      return "\xA0";
    case 76:
      return "\u2028";
    case 80:
      return "\u2029";
    default:
      return "";
  }
}
var simpleEscapeCheck = new Array(256);
var simpleEscapeMap = new Array(256);
for (let i = 0; i < 256; i++) {
  simpleEscapeCheck[i] = simpleEscapeSequence(i) ? 1 : 0;
  simpleEscapeMap[i] = simpleEscapeSequence(i);
}
function charFromCodepoint(c) {
  if (c <= 65535) return String.fromCharCode(c);
  return String.fromCharCode((c - 65536 >> 10) + 55296, (c - 65536 & 1023) + 56320);
}
function fromHexCode$1(c) {
  if (c >= 48 && c <= 57) return c - 48;
  return (c | 32) - 97 + 10;
}
function escapedHexLen$1(c) {
  if (c === 120) return 2;
  if (c === 117) return 4;
  return 8;
}
function skipFoldedBreaks(input, position, end) {
  let breaks = 0;
  while (position < end) {
    const ch = input.charCodeAt(position);
    if (ch === 10) {
      breaks++;
      position++;
    } else if (ch === 13) {
      breaks++;
      position++;
      if (input.charCodeAt(position) === 10) position++;
    } else if (ch === 32 || ch === 9) position++;
    else break;
  }
  return {
    position,
    breaks
  };
}
function foldedBreaks(count) {
  if (count === 1) return " ";
  return "\n".repeat(count - 1);
}
function getPlainValue(input, start, end) {
  let result = "";
  let position = start;
  let captureStart = start;
  let captureEnd = start;
  while (position < end) {
    const ch = input.charCodeAt(position);
    if (ch === 10 || ch === 13) {
      result += input.slice(captureStart, captureEnd);
      const fold = skipFoldedBreaks(input, position, end);
      result += foldedBreaks(fold.breaks);
      position = captureStart = captureEnd = fold.position;
    } else {
      position++;
      if (ch !== 32 && ch !== 9) captureEnd = position;
    }
  }
  return result + input.slice(captureStart, captureEnd);
}
function getSingleQuotedValue(input, start, end) {
  let result = "";
  let position = start;
  let captureStart = start;
  let captureEnd = start;
  while (position < end) {
    const ch = input.charCodeAt(position);
    if (ch === 39) {
      result += input.slice(captureStart, position) + "'";
      position += 2;
      captureStart = captureEnd = position;
    } else if (ch === 10 || ch === 13) {
      result += input.slice(captureStart, captureEnd);
      const fold = skipFoldedBreaks(input, position, end);
      result += foldedBreaks(fold.breaks);
      position = captureStart = captureEnd = fold.position;
    } else {
      position++;
      if (ch !== 32 && ch !== 9) captureEnd = position;
    }
  }
  return result + input.slice(captureStart, end);
}
function getDoubleQuotedValue(input, start, end) {
  let result = "";
  let position = start;
  let captureStart = start;
  let captureEnd = start;
  while (position < end) {
    const ch = input.charCodeAt(position);
    if (ch === 92) {
      result += input.slice(captureStart, position);
      position++;
      const escaped = input.charCodeAt(position);
      if (escaped === 10 || escaped === 13) position = skipFoldedBreaks(input, position, end).position;
      else if (escaped < 256 && simpleEscapeCheck[escaped]) {
        result += simpleEscapeMap[escaped];
        position++;
      } else {
        let hexLength = escapedHexLen$1(escaped);
        let hexResult = 0;
        for (; hexLength > 0; hexLength--) {
          position++;
          const digit = fromHexCode$1(input.charCodeAt(position));
          hexResult = (hexResult << 4) + digit;
        }
        result += charFromCodepoint(hexResult);
        position++;
      }
      captureStart = captureEnd = position;
    } else if (ch === 10 || ch === 13) {
      result += input.slice(captureStart, captureEnd);
      const fold = skipFoldedBreaks(input, position, end);
      result += foldedBreaks(fold.breaks);
      position = captureStart = captureEnd = fold.position;
    } else {
      position++;
      if (ch !== 32 && ch !== 9) captureEnd = position;
    }
  }
  return result + input.slice(captureStart, end);
}
function getBlockValue(input, start, end, indent, chomping, folded) {
  const textIndent = indent < 0 ? 0 : indent;
  const region = input.slice(start, end).replace(/\r\n?/g, "\n");
  const lines = region === "" ? [] : (region.endsWith("\n") ? region.slice(0, -1) : region).split("\n");
  let result = "";
  let didReadContent = false;
  let emptyLines = 0;
  let atMoreIndented = false;
  for (const line of lines) {
    let column = 0;
    while (column < textIndent && line.charCodeAt(column) === 32) column++;
    if (indent < 0 || column >= line.length) {
      emptyLines++;
      continue;
    }
    const content = line.slice(textIndent);
    const first = content.charCodeAt(0);
    if (folded) if (first === 32 || first === 9) {
      atMoreIndented = true;
      result += "\n".repeat(didReadContent ? 1 + emptyLines : emptyLines);
    } else if (atMoreIndented) {
      atMoreIndented = false;
      result += "\n".repeat(emptyLines + 1);
    } else if (emptyLines === 0) {
      if (didReadContent) result += " ";
    } else result += "\n".repeat(emptyLines);
    else result += "\n".repeat(didReadContent ? 1 + emptyLines : emptyLines);
    result += content;
    didReadContent = true;
    emptyLines = 0;
  }
  if (chomping === CHOMPING_MODE.KEEP) result += "\n".repeat(didReadContent ? 1 + emptyLines : emptyLines);
  else if (chomping !== CHOMPING_MODE.STRIP) {
    if (didReadContent) result += "\n";
  }
  return result;
}
function getScalarValue(input, scalar) {
  if (scalar.valueStart === NO_RANGE$3) return "";
  const { valueStart, valueEnd } = scalar;
  if (scalar.fast) return input.slice(valueStart, valueEnd);
  switch (scalar.style) {
    case SCALAR_STYLE.SINGLE_QUOTED:
      return getSingleQuotedValue(input, valueStart, valueEnd);
    case SCALAR_STYLE.DOUBLE_QUOTED:
      return getDoubleQuotedValue(input, valueStart, valueEnd);
    case SCALAR_STYLE.LITERAL_BLOCK:
      return getBlockValue(input, valueStart, valueEnd, scalar.indent, scalar.chomping, false);
    case SCALAR_STYLE.FOLDED_BLOCK:
      return getBlockValue(input, valueStart, valueEnd, scalar.indent, scalar.chomping, true);
    default:
      return getPlainValue(input, valueStart, valueEnd);
  }
}
var DEFAULT_TAG_HANDLERS = Object.assign(/* @__PURE__ */ Object.create(null), {
  "!": "!",
  "!!": "tag:yaml.org,2002:"
});
function tagNameFull(rawTag, tagHandlers) {
  if (rawTag.startsWith("!<") && rawTag.endsWith(">")) return decodeURIComponent(rawTag.slice(2, -1));
  const handleEnd = rawTag.indexOf("!", 1);
  const handle = handleEnd === -1 ? "!" : rawTag.slice(0, handleEnd + 1);
  const prefix = tagHandlers?.[handle] ?? DEFAULT_TAG_HANDLERS[handle] ?? handle;
  return decodeURIComponent(prefix) + decodeURIComponent(rawTag.slice(handle.length));
}
var NO_RANGE$2 = -1;
var MERGE_TAG_NAME = "tag:yaml.org,2002:merge";
var DEFAULT_CONSTRUCTOR_OPTIONS = {
  filename: "",
  schema: CORE_SCHEMA,
  json: false,
  maxTotalMergeKeys: 1e4,
  maxAliases: -1
};
function eventPosition$1(event) {
  if ("tagStart" in event && event.tagStart !== NO_RANGE$2) return event.tagStart;
  if ("anchorStart" in event && event.anchorStart !== NO_RANGE$2) return event.anchorStart;
  if ("valueStart" in event && event.valueStart !== NO_RANGE$2) return event.valueStart;
  if ("start" in event) return event.start;
  return 0;
}
function throwError$1(state, message) {
  YAMLException.throwAt(state.source, state.position, message, state.filename);
}
function finalizeCollection(state, position, tag, carrier) {
  try {
    return tag.finalize(carrier);
  } catch (error) {
    if (error instanceof YAMLException) throw error;
    YAMLException.throwAt(state.source, position, error instanceof Error ? error.message : String(error), state.filename);
  }
}
function constructScalar(state, event) {
  const source = getScalarValue(state.source, event);
  const rawTag = event.tagStart === NO_RANGE$2 ? "" : state.source.slice(event.tagStart, event.tagEnd);
  const strTag2 = state.schema.defaultScalarTag;
  if (rawTag !== "") {
    if (rawTag === "!") return {
      value: source,
      tag: strTag2
    };
    const tagName = tagNameFull(rawTag, state.tagHandlers);
    const scalarTag = state.schema.lookupScalarTag(tagName);
    if (scalarTag) {
      const result = scalarTag.resolve(source, true, tagName);
      if (result === NOT_RESOLVED) throwError$1(state, `cannot resolve a node with !<${tagName}> explicit tag`);
      return {
        value: result,
        tag: scalarTag
      };
    }
    const collectionTagDef = state.schema.lookupMappingTag(tagName) ?? state.schema.lookupSequenceTag(tagName);
    if (collectionTagDef) {
      if (source !== "") throwError$1(state, `cannot resolve a node with !<${tagName}> explicit tag`);
      const carrier = collectionTagDef.create(tagName);
      return {
        value: collectionTagDef.carrierIsResult ? carrier : finalizeCollection(state, state.position, collectionTagDef, carrier),
        tag: collectionTagDef
      };
    }
    throwError$1(state, `unknown scalar tag !<${tagName}>`);
  }
  if (event.style === SCALAR_STYLE.PLAIN) return state.schema.resolveImplicitScalarTag(source);
  return {
    value: strTag2.resolve(source, false, strTag2.tagName),
    tag: strTag2
  };
}
function collectionTagName(state, event, defaultTagName) {
  const rawTag = event.tagStart === NO_RANGE$2 ? "" : state.source.slice(event.tagStart, event.tagEnd);
  return rawTag === "" || rawTag === "!" ? defaultTagName : tagNameFull(rawTag, state.tagHandlers);
}
function isMappingTag(tag) {
  return tag.nodeKind === "mapping";
}
function chargeMergeWork(state) {
  state.totalMergeKeys++;
  if (state.maxTotalMergeKeys !== -1 && state.totalMergeKeys > state.maxTotalMergeKeys) throwError$1(state, `merge keys exceeded maxTotalMergeKeys (${state.maxTotalMergeKeys})`);
}
function mergeKeys(state, frame, source, sourceTag) {
  chargeMergeWork(state);
  for (const sourceKey of sourceTag.keys(source)) {
    chargeMergeWork(state);
    if (frame.tag.has(frame.value, sourceKey)) continue;
    const err = frame.tag.addPair(frame.value, sourceKey, sourceTag.get(source, sourceKey));
    if (err) throwError$1(state, err);
    frame.overridable ??= /* @__PURE__ */ new Set();
    frame.overridable.add(sourceKey);
  }
}
function mergeSource(state, frame, source, sourceTag) {
  state.position = frame.keyPosition;
  if (isMappingTag(sourceTag)) mergeKeys(state, frame, source, sourceTag);
  else if (sourceTag.nodeKind === "sequence" && Array.isArray(source)) {
    if (source.length > 100) throwError$1(state, "abnormal merge sequence size");
    for (const element of source) {
      const elementTag = state.nodeTags.get(element);
      if (!elementTag) throwError$1(state, "cannot merge mappings; the provided source object is unacceptable");
      mergeKeys(state, frame, element, elementTag);
    }
  } else throwError$1(state, "cannot merge mappings; the provided source object is unacceptable");
}
function addMappingValue(state, frame, key, value, tag) {
  state.position = frame.keyPosition;
  if (frame.keyIsMerge) {
    mergeSource(state, frame, value, tag);
    return;
  }
  if (!state.json && frame.tag.has(frame.value, key) && !frame.overridable?.has(key)) throwError$1(state, "duplicated mapping key");
  const err = frame.tag.addPair(frame.value, key, value);
  if (err) throwError$1(state, err);
  frame.overridable?.delete(key);
}
function addValue(state, value, tag) {
  const frame = state.frames[state.frames.length - 1];
  if (frame.kind === "document") {
    frame.value = value;
    frame.hasValue = true;
  } else if (frame.kind === "sequence") {
    if (isMappingTag(tag)) state.nodeTags.set(value, tag);
    const err = frame.tag.addItem(frame.value, value, frame.index++);
    if (err) throwError$1(state, err);
  } else if (frame.hasKey) {
    const key = frame.key;
    frame.key = void 0;
    frame.hasKey = false;
    addMappingValue(state, frame, key, value, tag);
  } else {
    frame.key = value;
    frame.keyPosition = state.position;
    frame.hasKey = true;
    frame.keyIsMerge = tag.tagName === MERGE_TAG_NAME;
  }
}
function storeAnchor(state, event, value, tag, isValueFinal) {
  if (event.anchorStart !== NO_RANGE$2) {
    const anchor = {
      value,
      tag,
      isValueFinal
    };
    state.anchors.set(state.source.slice(event.anchorStart, event.anchorEnd), anchor);
    return anchor;
  }
  return null;
}
function constructFromEvents(events, options) {
  const state = {
    ...DEFAULT_CONSTRUCTOR_OPTIONS,
    ...options,
    events,
    documents: [],
    eventIndex: 0,
    position: 0,
    frames: [],
    anchors: /* @__PURE__ */ new Map(),
    nodeTags: /* @__PURE__ */ new Map(),
    tagHandlers: /* @__PURE__ */ Object.create(null),
    totalMergeKeys: 0,
    aliasCount: 0
  };
  while (state.eventIndex < state.events.length) {
    const event = state.events[state.eventIndex++];
    state.position = eventPosition$1(event);
    switch (event.type) {
      case EVENT_ID.DOCUMENT:
        state.anchors = /* @__PURE__ */ new Map();
        state.nodeTags = /* @__PURE__ */ new Map();
        state.aliasCount = 0;
        state.tagHandlers = /* @__PURE__ */ Object.create(null);
        for (const directive of event.directives) if (directive.kind === "tag") state.tagHandlers[directive.handle] = directive.prefix;
        state.frames.push({
          kind: "document",
          position: state.position,
          value: void 0,
          hasValue: false
        });
        break;
      case EVENT_ID.SCALAR: {
        const { value, tag } = constructScalar(state, event);
        storeAnchor(state, event, value, tag, true);
        addValue(state, value, tag);
        break;
      }
      case EVENT_ID.SEQUENCE: {
        const tagName = collectionTagName(state, event, "tag:yaml.org,2002:seq");
        const tag = state.schema.lookupSequenceTag(tagName);
        if (!tag) throwError$1(state, `unknown sequence tag !<${tagName}>`);
        const value = tag.create(tagName);
        const anchor = storeAnchor(state, event, value, tag, tag.carrierIsResult);
        state.frames.push({
          kind: "sequence",
          position: state.position,
          value,
          tag,
          anchor,
          index: 0
        });
        break;
      }
      case EVENT_ID.MAPPING: {
        const tagName = collectionTagName(state, event, "tag:yaml.org,2002:map");
        const tag = state.schema.lookupMappingTag(tagName);
        if (!tag) throwError$1(state, `unknown mapping tag !<${tagName}>`);
        const value = tag.create(tagName);
        const anchor = storeAnchor(state, event, value, tag, tag.carrierIsResult);
        state.frames.push({
          kind: "mapping",
          position: state.position,
          value,
          tag,
          anchor,
          key: void 0,
          keyPosition: state.position,
          hasKey: false,
          keyIsMerge: false,
          overridable: null
        });
        break;
      }
      case EVENT_ID.ALIAS: {
        if (state.maxAliases !== -1 && ++state.aliasCount > state.maxAliases) throwError$1(state, `aliases exceeded maxAliases (${state.maxAliases})`);
        const name = state.source.slice(event.anchorStart, event.anchorEnd);
        const anchor = state.anchors.get(name);
        if (!anchor) throwError$1(state, `unidentified alias "${name}"`);
        if (!anchor.isValueFinal) throwError$1(state, `recursive alias "${name}" is not supported for tag ${anchor.tag.tagName} because it uses finalize()`);
        addValue(state, anchor.value, anchor.tag);
        break;
      }
      case EVENT_ID.POP: {
        const frame = state.frames.pop();
        if (frame.kind === "mapping" && frame.hasKey) {
          state.position = frame.keyPosition;
          throwError$1(state, "incomplete mapping pair in event stream");
        }
        if (frame.kind === "document") state.documents.push(frame.value);
        else {
          const value = frame.tag.carrierIsResult ? frame.value : finalizeCollection(state, frame.position, frame.tag, frame.value);
          if (frame.anchor) {
            frame.anchor.value = value;
            frame.anchor.isValueFinal = true;
          }
          addValue(state, value, frame.tag);
        }
        break;
      }
    }
  }
  return state.documents;
}
var NO_RANGE$1 = -1;
var HAS_OWN = Object.prototype.hasOwnProperty;
var CONTEXT_FLOW_IN = 1;
var CONTEXT_FLOW_OUT = 2;
var CONTEXT_BLOCK_IN = 3;
var CONTEXT_BLOCK_OUT = 4;
var PATTERN_NON_PRINTABLE = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x84\x86-\x9F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/;
var PATTERN_FLOW_INDICATORS = /[,\[\]{}]/;
var PATTERN_TAG_HANDLE = /^(?:!|!!|![0-9A-Za-z-]+!)$/;
var NS_URI_CHAR = String.raw`(?:%[0-9A-Fa-f]{2}|[0-9A-Za-z\-#;/?:@&=+$,_.!~*'()\[\]])`;
var NS_TAG_CHAR = String.raw`(?:%[0-9A-Fa-f]{2}|[0-9A-Za-z\-#;/?:@&=+$.~*'()_])`;
var PATTERN_TAG_URI = new RegExp(`^(?:${NS_URI_CHAR})*$`);
var PATTERN_TAG_SUFFIX = new RegExp(`^(?:${NS_TAG_CHAR})+$`);
var PATTERN_TAG_PREFIX = new RegExp(`^(?:!(?:${NS_URI_CHAR})*|${NS_TAG_CHAR}(?:${NS_URI_CHAR})*)$`);
var DEFAULT_PARSER_OPTIONS = {
  filename: "",
  maxDepth: 100
};
function addDocumentEvent(state, explicitStart, explicitEnd) {
  state.events.push({
    type: EVENT_ID.DOCUMENT,
    explicitStart,
    explicitEnd,
    directives: state.directives
  });
}
function addSequenceEvent(state, start, anchorStart, anchorEnd, tagStart, tagEnd, style) {
  state.events.push({
    type: EVENT_ID.SEQUENCE,
    start,
    anchorStart,
    anchorEnd,
    tagStart,
    tagEnd,
    style
  });
}
function addMappingEvent(state, start, anchorStart, anchorEnd, tagStart, tagEnd, style) {
  state.events.push({
    type: EVENT_ID.MAPPING,
    start,
    anchorStart,
    anchorEnd,
    tagStart,
    tagEnd,
    style
  });
}
function insertFlowPairMappingEvent(state, snapshot) {
  state.events.splice(snapshot.eventsLength, 0, {
    type: EVENT_ID.MAPPING,
    start: snapshot.position,
    anchorStart: NO_RANGE$1,
    anchorEnd: NO_RANGE$1,
    tagStart: NO_RANGE$1,
    tagEnd: NO_RANGE$1,
    style: COLLECTION_STYLE.FLOW
  });
}
function addScalarEvent(state, valueStart, valueEnd, anchorStart, anchorEnd, tagStart, tagEnd, style, chomping = CHOMPING_MODE.CLIP, indent = -1, fast = false) {
  state.events.push({
    type: EVENT_ID.SCALAR,
    valueStart,
    valueEnd,
    anchorStart,
    anchorEnd,
    tagStart,
    tagEnd,
    style,
    chomping,
    indent,
    fast
  });
}
function addAliasEvent(state, anchorStart, anchorEnd) {
  state.events.push({
    type: EVENT_ID.ALIAS,
    anchorStart,
    anchorEnd
  });
}
function addPopEvent(state) {
  state.events.push({ type: EVENT_ID.POP });
}
function addEmptyScalarEvent(state) {
  addScalarEvent(state, NO_RANGE$1, NO_RANGE$1, NO_RANGE$1, NO_RANGE$1, NO_RANGE$1, NO_RANGE$1, SCALAR_STYLE.PLAIN);
}
function emptyProperties() {
  return {
    anchorStart: NO_RANGE$1,
    anchorEnd: NO_RANGE$1,
    tagStart: NO_RANGE$1,
    tagEnd: NO_RANGE$1
  };
}
function snapshotState(state) {
  return {
    position: state.position,
    line: state.line,
    lineStart: state.lineStart,
    lineIndent: state.lineIndent,
    firstTabInLine: state.firstTabInLine,
    eventsLength: state.events.length
  };
}
function restoreState(state, snapshot) {
  state.position = snapshot.position;
  state.line = snapshot.line;
  state.lineStart = snapshot.lineStart;
  state.lineIndent = snapshot.lineIndent;
  state.firstTabInLine = snapshot.firstTabInLine;
  state.events.length = snapshot.eventsLength;
}
function throwError(state, message) {
  YAMLException.throwAt(state.input.slice(0, state.length), state.position, message, state.filename);
}
function isEol(c) {
  return c === 10 || c === 13;
}
function isWhiteSpace(c) {
  return c === 9 || c === 32;
}
function isWsOrEol(c) {
  return isWhiteSpace(c) || isEol(c);
}
function isWsOrEolOrEnd(c) {
  return c === 0 || isWsOrEol(c);
}
function isFlowIndicator(c) {
  return c === 44 || c === 91 || c === 93 || c === 123 || c === 125;
}
function fromDecimalCode(c) {
  return c >= 48 && c <= 57 ? c - 48 : -1;
}
function fromHexCode(c) {
  if (c >= 48 && c <= 57) return c - 48;
  const lc = c | 32;
  if (lc >= 97 && lc <= 102) return lc - 97 + 10;
  return -1;
}
function escapedHexLen(c) {
  if (c === 120) return 2;
  if (c === 117) return 4;
  if (c === 85) return 8;
  return 0;
}
function isSimpleEscape(c) {
  return c === 48 || c === 97 || c === 98 || c === 116 || c === 9 || c === 110 || c === 118 || c === 102 || c === 114 || c === 101 || c === 32 || c === 34 || c === 47 || c === 92 || c === 78 || c === 95 || c === 76 || c === 80;
}
function consumeLineBreak(state) {
  if (state.input.charCodeAt(state.position) === 10) state.position++;
  else {
    state.position++;
    if (state.input.charCodeAt(state.position) === 10) state.position++;
  }
  state.line++;
  state.lineStart = state.position;
  state.lineIndent = 0;
  state.firstTabInLine = -1;
}
function skipSeparationSpace(state, allowComments) {
  let lineBreaks = 0;
  let ch = state.input.charCodeAt(state.position);
  let hasSeparation = state.position === state.lineStart || isWsOrEol(state.input.charCodeAt(state.position - 1));
  while (ch !== 0) {
    while (isWhiteSpace(ch)) {
      hasSeparation = true;
      if (ch === 9 && state.firstTabInLine === -1) state.firstTabInLine = state.position;
      ch = state.input.charCodeAt(++state.position);
    }
    if (allowComments && hasSeparation && ch === 35) do
      ch = state.input.charCodeAt(++state.position);
    while (!isEol(ch) && ch !== 0);
    if (!isEol(ch)) break;
    consumeLineBreak(state);
    lineBreaks++;
    hasSeparation = true;
    ch = state.input.charCodeAt(state.position);
    while (ch === 32) {
      state.lineIndent++;
      ch = state.input.charCodeAt(++state.position);
    }
  }
  return lineBreaks;
}
function testDocumentSeparator(state, position = state.position) {
  const ch = state.input.charCodeAt(position);
  if ((ch === 45 || ch === 46) && ch === state.input.charCodeAt(position + 1) && ch === state.input.charCodeAt(position + 2)) {
    const following = state.input.charCodeAt(position + 3);
    return following === 0 || isWsOrEol(following);
  }
  return false;
}
function skipByteOrderMark(state) {
  if (state.position === state.lineStart && state.input.charCodeAt(state.position) === 65279) {
    state.position++;
    state.lineStart = state.position;
  }
}
function testDocumentBoundary(state) {
  if (state.position !== state.lineStart) return false;
  if (testDocumentSeparator(state)) return true;
  if (state.input.charCodeAt(state.position) !== 65279) return false;
  const snapshot = snapshotState(state);
  skipByteOrderMark(state);
  skipSeparationSpace(state, true);
  const ch = state.input.charCodeAt(state.position);
  const result = state.position === state.lineStart && (ch === 37 || ch === 45 && testDocumentSeparator(state));
  restoreState(state, snapshot);
  return result;
}
function skipUntilLineEnd(state) {
  let ch = state.input.charCodeAt(state.position);
  while (ch !== 0 && !isEol(ch)) ch = state.input.charCodeAt(++state.position);
}
function checkPrintable(state, start, end) {
  if (PATTERN_NON_PRINTABLE.test(state.input.slice(start, end))) throwError(state, "the stream contains non-printable characters");
}
function readTagProperty(state, props, inFlow) {
  if (state.input.charCodeAt(state.position) !== 33) return false;
  if (props.tagStart !== NO_RANGE$1) throwError(state, "duplication of a tag property");
  const start = state.position;
  let isVerbatim = false;
  let isNamed = false;
  let tagHandle = "!";
  let ch = state.input.charCodeAt(++state.position);
  if (ch === 60) {
    isVerbatim = true;
    ch = state.input.charCodeAt(++state.position);
  } else if (ch === 33) {
    isNamed = true;
    tagHandle = "!!";
    ch = state.input.charCodeAt(++state.position);
  }
  let suffixStart = state.position;
  let tagName;
  if (isVerbatim) {
    while (ch !== 0 && ch !== 62) ch = state.input.charCodeAt(++state.position);
    if (ch !== 62) throwError(state, "unexpected end of the stream within a verbatim tag");
    tagName = state.input.slice(suffixStart, state.position);
    state.position++;
  } else {
    while (ch !== 0 && !isWsOrEol(ch) && !(inFlow && isFlowIndicator(ch))) {
      if (ch === 33) if (!isNamed) {
        tagHandle = state.input.slice(suffixStart - 1, state.position + 1);
        if (!PATTERN_TAG_HANDLE.test(tagHandle)) throwError(state, "named tag handle cannot contain such characters");
        isNamed = true;
        suffixStart = state.position + 1;
      } else throwError(state, "tag suffix cannot contain exclamation marks");
      ch = state.input.charCodeAt(++state.position);
    }
    tagName = state.input.slice(suffixStart, state.position);
    if (PATTERN_FLOW_INDICATORS.test(tagName)) throwError(state, "tag suffix cannot contain flow indicator characters");
  }
  if (tagName && !(isVerbatim ? PATTERN_TAG_URI.test(tagName) : PATTERN_TAG_SUFFIX.test(tagName))) throwError(state, `tag name cannot contain such characters: ${tagName}`);
  if (!isVerbatim && tagHandle !== "!" && tagHandle !== "!!" && !HAS_OWN.call(state.tagHandlers, tagHandle)) throwError(state, `undeclared tag handle "${tagHandle}"`);
  props.tagStart = start;
  props.tagEnd = state.position;
  return true;
}
function readAnchorProperty(state, props) {
  if (state.input.charCodeAt(state.position) !== 38) return false;
  if (props.anchorStart !== NO_RANGE$1) throwError(state, "duplication of an anchor property");
  state.position++;
  const start = state.position;
  while (state.input.charCodeAt(state.position) !== 0 && !isWsOrEol(state.input.charCodeAt(state.position)) && !isFlowIndicator(state.input.charCodeAt(state.position))) state.position++;
  if (state.position === start) throwError(state, "name of an anchor node must contain at least one character");
  props.anchorStart = start;
  props.anchorEnd = state.position;
  return true;
}
function readAlias(state, props) {
  if (state.input.charCodeAt(state.position) !== 42) return false;
  if (props.anchorStart !== NO_RANGE$1 || props.tagStart !== NO_RANGE$1) throwError(state, "alias node should not have any properties");
  state.position++;
  const start = state.position;
  while (state.input.charCodeAt(state.position) !== 0 && !isWsOrEol(state.input.charCodeAt(state.position)) && !isFlowIndicator(state.input.charCodeAt(state.position))) state.position++;
  if (state.position === start) throwError(state, "name of an alias node must contain at least one character");
  addAliasEvent(state, start, state.position);
  return true;
}
function readFlowScalarBreak(state, nodeIndent) {
  skipSeparationSpace(state, false);
  if (state.lineIndent < nodeIndent) throwError(state, "deficient indentation");
}
function readSingleQuotedScalar(state, nodeIndent, props) {
  if (state.input.charCodeAt(state.position) !== 39) return false;
  state.position++;
  const start = state.position;
  let simple = true;
  while (state.input.charCodeAt(state.position) !== 0) {
    const ch = state.input.charCodeAt(state.position);
    if (ch === 39) {
      if (state.input.charCodeAt(state.position + 1) === 39) {
        simple = false;
        state.position += 2;
        continue;
      }
      const end = state.position;
      state.position++;
      addScalarEvent(state, start, end, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, SCALAR_STYLE.SINGLE_QUOTED, CHOMPING_MODE.CLIP, -1, simple);
      return true;
    }
    if (isEol(ch)) {
      simple = false;
      readFlowScalarBreak(state, nodeIndent);
    } else if (state.position === state.lineStart && testDocumentSeparator(state)) throwError(state, "unexpected end of the document within a single quoted scalar");
    else if (ch !== 9 && ch < 32) throwError(state, "expected valid JSON character");
    else state.position++;
  }
  throwError(state, "unexpected end of the stream within a single quoted scalar");
}
function readDoubleQuotedScalar(state, nodeIndent, props) {
  if (state.input.charCodeAt(state.position) !== 34) return false;
  state.position++;
  const start = state.position;
  let simple = true;
  while (state.input.charCodeAt(state.position) !== 0) {
    const ch = state.input.charCodeAt(state.position);
    if (ch === 34) {
      const end = state.position;
      state.position++;
      addScalarEvent(state, start, end, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, SCALAR_STYLE.DOUBLE_QUOTED, CHOMPING_MODE.CLIP, -1, simple);
      return true;
    }
    if (ch === 92) {
      simple = false;
      const escaped = state.input.charCodeAt(++state.position);
      if (isEol(escaped)) readFlowScalarBreak(state, nodeIndent);
      else if (isSimpleEscape(escaped)) state.position++;
      else {
        let hexLength = escapedHexLen(escaped);
        if (hexLength === 0) throwError(state, "unknown escape sequence");
        while (hexLength-- > 0) {
          state.position++;
          if (fromHexCode(state.input.charCodeAt(state.position)) < 0) throwError(state, "expected hexadecimal character");
        }
        state.position++;
      }
    } else if (isEol(ch)) {
      simple = false;
      readFlowScalarBreak(state, nodeIndent);
    } else if (state.position === state.lineStart && testDocumentSeparator(state)) throwError(state, "unexpected end of the document within a double quoted scalar");
    else if (ch !== 9 && ch < 32) throwError(state, "expected valid JSON character");
    else state.position++;
  }
  throwError(state, "unexpected end of the stream within a double quoted scalar");
}
function readBlockScalar(state, parentIndent, props) {
  const ch = state.input.charCodeAt(state.position);
  let chomping = CHOMPING_MODE.CLIP;
  let indent = -1;
  let detectedIndent = false;
  if (ch !== 124 && ch !== 62) return false;
  const style = ch === 124 ? SCALAR_STYLE.LITERAL_BLOCK : SCALAR_STYLE.FOLDED_BLOCK;
  state.position++;
  while (state.input.charCodeAt(state.position) !== 0) {
    const current = state.input.charCodeAt(state.position);
    const digit = fromDecimalCode(current);
    if (current === 43 || current === 45) {
      if (chomping !== CHOMPING_MODE.CLIP) throwError(state, "repeat of a chomping mode identifier");
      chomping = current === 43 ? CHOMPING_MODE.KEEP : CHOMPING_MODE.STRIP;
      state.position++;
    } else if (digit >= 0) {
      if (digit === 0) throwError(state, "bad explicit indentation width of a block scalar; it cannot be less than one");
      if (detectedIndent) throwError(state, "repeat of an indentation width identifier");
      indent = parentIndent + digit - 1;
      detectedIndent = true;
      state.position++;
    } else break;
  }
  let hadWhitespace = false;
  while (isWhiteSpace(state.input.charCodeAt(state.position))) {
    hadWhitespace = true;
    state.position++;
  }
  if (hadWhitespace && state.input.charCodeAt(state.position) === 35) skipUntilLineEnd(state);
  if (isEol(state.input.charCodeAt(state.position))) consumeLineBreak(state);
  else if (state.input.charCodeAt(state.position) !== 0) throwError(state, "a line break is expected");
  let contentIndent = detectedIndent ? indent : -1;
  let maxLeadingIndent = 0;
  const valueStart = state.position;
  let valueEnd = state.position;
  while (state.input.charCodeAt(state.position) !== 0) {
    const linePosition = state.position;
    let column = 0;
    while (state.input.charCodeAt(linePosition + column) === 32) column++;
    const first = state.input.charCodeAt(linePosition + column);
    if (first === 0) {
      if (contentIndent >= 0) {
        if (column > contentIndent) valueEnd = linePosition + column;
      } else if (column > 0) valueEnd = linePosition + column;
      break;
    }
    if (testDocumentBoundary(state)) break;
    if (!detectedIndent && contentIndent === -1 && isEol(first)) maxLeadingIndent = Math.max(maxLeadingIndent, column);
    if (!detectedIndent && contentIndent === -1 && !isEol(first)) {
      if (first === 9 && column < parentIndent) {
        state.position = linePosition + column;
        throwError(state, "tab characters must not be used in indentation");
      }
      if (column < maxLeadingIndent) {
        state.position = linePosition + column;
        throwError(state, "bad indentation of a mapping entry");
      }
    }
    if (contentIndent === -1 && first !== 0 && !isEol(first) && column < parentIndent) {
      state.lineIndent = column;
      state.position = linePosition + column;
      break;
    }
    if (!detectedIndent && first !== 0 && !isEol(first) && contentIndent === -1) contentIndent = column;
    const requiredIndent = contentIndent === -1 ? parentIndent + 1 : contentIndent;
    if (first !== 0 && !isEol(first) && column < requiredIndent) {
      state.lineIndent = column;
      state.position = linePosition + column;
      break;
    }
    skipUntilLineEnd(state);
    valueEnd = state.position;
    if (isEol(state.input.charCodeAt(state.position))) {
      consumeLineBreak(state);
      valueEnd = state.position;
    }
  }
  checkPrintable(state, valueStart, valueEnd);
  addScalarEvent(state, valueStart, valueEnd, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, style, chomping, contentIndent);
  return true;
}
function canStartPlainScalar(state, nodeContext) {
  const ch = state.input.charCodeAt(state.position);
  const inFlow = nodeContext === CONTEXT_FLOW_IN;
  if (ch === 0 || isWsOrEol(ch) || ch === 35 || ch === 38 || ch === 42 || ch === 33 || ch === 124 || ch === 62 || ch === 39 || ch === 34 || ch === 37 || ch === 64 || ch === 96 || inFlow && isFlowIndicator(ch)) return false;
  if (ch === 63 || ch === 45) {
    const following = state.input.charCodeAt(state.position + 1);
    if (isWsOrEolOrEnd(following) || inFlow && isFlowIndicator(following)) return false;
  }
  return true;
}
function readPlainScalar(state, nodeIndent, nodeContext, props) {
  if (!canStartPlainScalar(state, nodeContext)) return false;
  const start = state.position;
  let end = state.position;
  let ch = state.input.charCodeAt(state.position);
  const inFlow = nodeContext === CONTEXT_FLOW_IN;
  let multiline = false;
  while (ch !== 0) {
    if (testDocumentBoundary(state)) break;
    if (ch === 58) {
      const following = state.input.charCodeAt(state.position + 1);
      if (isWsOrEolOrEnd(following) || inFlow && isFlowIndicator(following)) break;
    } else if (ch === 35) {
      if (isWsOrEol(state.input.charCodeAt(state.position - 1))) break;
    } else if (inFlow && isFlowIndicator(ch)) break;
    else if (isEol(ch)) {
      const savedPosition = state.position;
      const savedLine = state.line;
      const savedLineStart = state.lineStart;
      const savedLineIndent = state.lineIndent;
      skipSeparationSpace(state, false);
      if (state.lineIndent >= nodeIndent) {
        multiline = true;
        ch = state.input.charCodeAt(state.position);
        continue;
      }
      state.position = savedPosition;
      state.line = savedLine;
      state.lineStart = savedLineStart;
      state.lineIndent = savedLineIndent;
      break;
    }
    if (!isWhiteSpace(ch)) end = state.position + 1;
    ch = state.input.charCodeAt(++state.position);
  }
  if (end === start) return false;
  checkPrintable(state, start, end);
  addScalarEvent(state, start, end, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, SCALAR_STYLE.PLAIN, CHOMPING_MODE.CLIP, -1, !multiline);
  return true;
}
function skipFlowSeparationSpace(state, nodeIndent) {
  const startLine = state.line;
  skipSeparationSpace(state, true);
  if (state.line > startLine && state.lineIndent < nodeIndent || state.firstTabInLine !== -1 && state.lineIndent < nodeIndent) throwError(state, "deficient indentation");
}
function readFlowCollection(state, nodeIndent, props) {
  const ch = state.input.charCodeAt(state.position);
  const isMapping = ch === 123;
  const start = state.position;
  let readNext = true;
  if (ch !== 91 && ch !== 123) return false;
  const terminator = isMapping ? 125 : 93;
  if (isMapping) addMappingEvent(state, start, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, COLLECTION_STYLE.FLOW);
  else addSequenceEvent(state, start, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, COLLECTION_STYLE.FLOW);
  state.position++;
  while (state.input.charCodeAt(state.position) !== 0) {
    skipFlowSeparationSpace(state, nodeIndent);
    let ch2 = state.input.charCodeAt(state.position);
    if (ch2 === terminator) {
      state.position++;
      addPopEvent(state);
      return true;
    } else if (!readNext) throwError(state, "missed comma between flow collection entries");
    else if (ch2 === 44) throwError(state, "expected the node content, but found ','");
    let isPair = false;
    let isExplicitPair = false;
    if (ch2 === 63 && isWsOrEol(state.input.charCodeAt(state.position + 1))) {
      isPair = isExplicitPair = true;
      state.position += 1;
      skipFlowSeparationSpace(state, nodeIndent);
    }
    const entryLine = state.line;
    const entryStart = snapshotState(state);
    const keyWasRead = parseNode(state, nodeIndent, CONTEXT_FLOW_IN, false, true);
    skipFlowSeparationSpace(state, nodeIndent);
    ch2 = state.input.charCodeAt(state.position);
    if ((isMapping || isExplicitPair || state.line === entryLine) && ch2 === 58) {
      isPair = true;
      state.position++;
      skipFlowSeparationSpace(state, nodeIndent);
      if (!isMapping) {
        insertFlowPairMappingEvent(state, entryStart);
        if (!keyWasRead) addEmptyScalarEvent(state);
      } else if (!keyWasRead) addEmptyScalarEvent(state);
      if (!parseNode(state, nodeIndent, CONTEXT_FLOW_IN, false, true)) addEmptyScalarEvent(state);
      skipFlowSeparationSpace(state, nodeIndent);
      if (!isMapping) addPopEvent(state);
    } else if (isMapping && isPair) {
      if (!keyWasRead) addEmptyScalarEvent(state);
      addEmptyScalarEvent(state);
    } else if (isMapping) addEmptyScalarEvent(state);
    else if (isPair) {
      insertFlowPairMappingEvent(state, entryStart);
      if (!keyWasRead) addEmptyScalarEvent(state);
      addEmptyScalarEvent(state);
      addPopEvent(state);
    }
    ch2 = state.input.charCodeAt(state.position);
    if (ch2 === 44) {
      readNext = true;
      state.position++;
    } else readNext = false;
  }
  throwError(state, "unexpected end of the stream within a flow collection");
}
function readBlockSequence(state, nodeIndent, props) {
  if (state.firstTabInLine !== -1 || state.input.charCodeAt(state.position) !== 45 || !isWsOrEolOrEnd(state.input.charCodeAt(state.position + 1))) return false;
  addSequenceEvent(state, state.position, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, COLLECTION_STYLE.BLOCK);
  while (state.input.charCodeAt(state.position) === 45 && isWsOrEolOrEnd(state.input.charCodeAt(state.position + 1))) {
    if (state.firstTabInLine !== -1) {
      state.position = state.firstTabInLine;
      throwError(state, "tab characters must not be used in indentation");
    }
    const entryLine = state.line;
    state.position++;
    const hadBreak = skipSeparationSpace(state, true) > 0;
    if (state.firstTabInLine !== -1 && state.input.charCodeAt(state.position) === 45 && isWsOrEolOrEnd(state.input.charCodeAt(state.position + 1))) throwError(state, "bad indentation of a sequence entry");
    if (hadBreak && state.lineIndent <= nodeIndent) addEmptyScalarEvent(state);
    else parseNode(state, nodeIndent, CONTEXT_BLOCK_IN, false, true);
    skipSeparationSpace(state, true);
    if (state.lineIndent < nodeIndent || state.position >= state.length) break;
    if (state.lineIndent > nodeIndent) throwError(state, "bad indentation of a sequence entry");
    if (state.line === entryLine && state.input.charCodeAt(state.position) === 45 && isWsOrEolOrEnd(state.input.charCodeAt(state.position + 1))) throwError(state, "bad indentation of a sequence entry");
  }
  addPopEvent(state);
  return true;
}
function readBlockMapping(state, nodeIndent, flowIndent, props) {
  let atExplicitKey = false;
  let detected = false;
  let mappingOpened = false;
  let pendingExplicitKey = false;
  if (state.firstTabInLine !== -1) return false;
  let ch = state.input.charCodeAt(state.position);
  while (ch !== 0) {
    if (!atExplicitKey && state.firstTabInLine !== -1) {
      state.position = state.firstTabInLine;
      throwError(state, "tab characters must not be used in indentation");
    }
    const following = state.input.charCodeAt(state.position + 1);
    const entryLine = state.line;
    if ((ch === 63 || ch === 58) && isWsOrEolOrEnd(following)) {
      if (!mappingOpened) {
        addMappingEvent(state, state.position, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, COLLECTION_STYLE.BLOCK);
        mappingOpened = true;
      }
      if (ch === 63) {
        if (atExplicitKey) addEmptyScalarEvent(state);
        detected = true;
        atExplicitKey = true;
      } else if (atExplicitKey) atExplicitKey = false;
      else {
        addEmptyScalarEvent(state);
        detected = true;
        atExplicitKey = false;
      }
      state.position += 1;
      pendingExplicitKey = true;
    } else {
      if (atExplicitKey) {
        addEmptyScalarEvent(state);
        atExplicitKey = false;
      }
      const beforeKey = snapshotState(state);
      if (!parseNode(state, flowIndent, CONTEXT_FLOW_OUT, false, true)) break;
      if (state.line === entryLine) {
        ch = state.input.charCodeAt(state.position);
        while (isWhiteSpace(ch)) ch = state.input.charCodeAt(++state.position);
        if (ch === 58) {
          ch = state.input.charCodeAt(++state.position);
          if (!isWsOrEolOrEnd(ch)) throwError(state, "a whitespace character is expected after the key-value separator within a block mapping");
          if (!mappingOpened) {
            restoreState(state, beforeKey);
            addMappingEvent(state, beforeKey.position, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, COLLECTION_STYLE.BLOCK);
            mappingOpened = true;
            parseNode(state, flowIndent, CONTEXT_FLOW_OUT, false, true);
            ch = state.input.charCodeAt(state.position);
            while (isWhiteSpace(ch)) ch = state.input.charCodeAt(++state.position);
            state.position++;
          }
          detected = true;
          atExplicitKey = false;
          pendingExplicitKey = false;
        } else if (detected) throwError(state, "expected ':' after a mapping key");
        else {
          if (props.anchorStart !== NO_RANGE$1 || props.tagStart !== NO_RANGE$1) {
            restoreState(state, beforeKey);
            return false;
          }
          return true;
        }
      } else if (detected) throwError(state, "can not read a block mapping entry; a multiline key may not be an implicit key");
      else {
        if (props.anchorStart !== NO_RANGE$1 || props.tagStart !== NO_RANGE$1) {
          restoreState(state, beforeKey);
          return false;
        }
        return true;
      }
    }
    if (parseNode(state, nodeIndent, CONTEXT_BLOCK_OUT, true, pendingExplicitKey)) pendingExplicitKey = false;
    if (!atExplicitKey) {
      if (pendingExplicitKey) {
        addEmptyScalarEvent(state);
        pendingExplicitKey = false;
      }
    }
    skipSeparationSpace(state, true);
    ch = state.input.charCodeAt(state.position);
    if ((state.line === entryLine || state.lineIndent > nodeIndent) && ch !== 0) throwError(state, "bad indentation of a mapping entry");
    else if (state.lineIndent < nodeIndent) break;
  }
  if (!detected) return false;
  if (atExplicitKey) addEmptyScalarEvent(state);
  if (mappingOpened) addPopEvent(state);
  return true;
}
function parseNode(state, parentIndent, nodeContext, allowToSeek, allowCompact, allowPropertyMapping = true) {
  if (state.depth >= state.maxDepth) throwError(state, `nesting exceeded maxDepth (${state.maxDepth})`);
  state.depth++;
  let indentStatus = 1;
  let atNewLine = false;
  let hasContent = false;
  let propertyStart = null;
  const props = emptyProperties();
  let allowBlockScalars = nodeContext === CONTEXT_BLOCK_OUT || nodeContext === CONTEXT_BLOCK_IN;
  let allowBlockCollections = allowBlockScalars;
  const allowBlockStyles = allowBlockScalars;
  if (allowToSeek && skipSeparationSpace(state, true)) {
    atNewLine = true;
    if (state.lineIndent > parentIndent) indentStatus = 1;
    else if (state.lineIndent === parentIndent) indentStatus = 0;
    else indentStatus = -1;
  }
  if (indentStatus === 1) while (true) {
    const ch = state.input.charCodeAt(state.position);
    const propertyState = snapshotState(state);
    if (atNewLine && indentStatus !== 1 && (ch === 33 || ch === 38)) break;
    if (atNewLine && allowBlockStyles && (props.tagStart !== NO_RANGE$1 || props.anchorStart !== NO_RANGE$1) && (ch === 33 || ch === 38)) {
      const fallbackState = snapshotState(state);
      const flowIndent = parentIndent + 1;
      if (readBlockMapping(state, state.position - state.lineStart, flowIndent, props) && state.events[fallbackState.eventsLength]?.type === EVENT_ID.MAPPING) {
        state.depth--;
        return true;
      }
      restoreState(state, fallbackState);
    }
    if (atNewLine && (ch === 33 && props.tagStart !== NO_RANGE$1 || ch === 38 && props.anchorStart !== NO_RANGE$1)) break;
    if (!readTagProperty(state, props, nodeContext === CONTEXT_FLOW_IN) && !readAnchorProperty(state, props)) break;
    if (propertyStart === null) propertyStart = propertyState;
    if (skipSeparationSpace(state, true)) {
      atNewLine = true;
      allowBlockCollections = allowBlockStyles;
      if (state.lineIndent > parentIndent) indentStatus = 1;
      else if (state.lineIndent === parentIndent) indentStatus = 0;
      else indentStatus = -1;
    } else allowBlockCollections = false;
  }
  if (allowBlockCollections) allowBlockCollections = atNewLine || allowCompact;
  if (indentStatus === 1 || nodeContext === CONTEXT_BLOCK_OUT) {
    const flowIndent = nodeContext === CONTEXT_FLOW_IN || nodeContext === CONTEXT_FLOW_OUT ? parentIndent : parentIndent + 1;
    const blockIndent = state.position - state.lineStart;
    if (indentStatus === 1) if (allowBlockCollections && (readBlockSequence(state, blockIndent, props) || readBlockMapping(state, blockIndent, flowIndent, props)) || readFlowCollection(state, flowIndent, props)) hasContent = true;
    else {
      const ch = state.input.charCodeAt(state.position);
      if (propertyStart !== null && allowPropertyMapping && allowBlockStyles && !allowBlockCollections && ch !== 124 && ch !== 62) {
        const fallbackState = snapshotState(state);
        const propertyIndent = propertyStart.position - propertyStart.lineStart;
        restoreState(state, propertyStart);
        if (readBlockMapping(state, propertyIndent, flowIndent, emptyProperties()) && state.events[fallbackState.eventsLength]?.type === EVENT_ID.MAPPING) hasContent = true;
        else restoreState(state, fallbackState);
      }
      if (!hasContent && (allowBlockScalars && readBlockScalar(state, flowIndent, props) || readSingleQuotedScalar(state, flowIndent, props) || readDoubleQuotedScalar(state, flowIndent, props) || readAlias(state, props) || readPlainScalar(state, flowIndent, nodeContext, props))) hasContent = true;
    }
    else if (indentStatus === 0) hasContent = allowBlockCollections && readBlockSequence(state, blockIndent, props);
  }
  allowBlockScalars = allowBlockScalars && !hasContent;
  if (!hasContent && (props.anchorStart !== NO_RANGE$1 || props.tagStart !== NO_RANGE$1 || allowBlockScalars)) {
    addScalarEvent(state, NO_RANGE$1, NO_RANGE$1, props.anchorStart, props.anchorEnd, props.tagStart, props.tagEnd, SCALAR_STYLE.PLAIN);
    hasContent = true;
  }
  state.depth--;
  return hasContent || props.anchorStart !== NO_RANGE$1 || props.tagStart !== NO_RANGE$1;
}
function readDirective(state) {
  if (state.lineIndent > 0 || state.input.charCodeAt(state.position) !== 37) return false;
  state.position++;
  const nameStart = state.position;
  while (state.input.charCodeAt(state.position) !== 0 && !isWsOrEol(state.input.charCodeAt(state.position))) state.position++;
  const name = state.input.slice(nameStart, state.position);
  const args = [];
  if (name.length === 0) throwError(state, "directive name must not be less than one character in length");
  while (state.input.charCodeAt(state.position) !== 0 && !isEol(state.input.charCodeAt(state.position))) {
    while (isWhiteSpace(state.input.charCodeAt(state.position))) state.position++;
    if (state.input.charCodeAt(state.position) === 35 || isEol(state.input.charCodeAt(state.position)) || state.input.charCodeAt(state.position) === 0) break;
    const start = state.position;
    while (state.input.charCodeAt(state.position) !== 0 && !isWsOrEol(state.input.charCodeAt(state.position))) state.position++;
    args.push(state.input.slice(start, state.position));
  }
  if (isEol(state.input.charCodeAt(state.position))) consumeLineBreak(state);
  if (name === "YAML") {
    if (state.directives.some((directive) => directive.kind === "yaml")) throwError(state, "duplication of %YAML directive");
    if (args.length !== 1) throwError(state, "YAML directive accepts exactly one argument");
    const match = /^([0-9]+)\.([0-9]+)$/.exec(args[0]);
    if (match === null) throwError(state, "ill-formed argument of the YAML directive");
    if (parseInt(match[1], 10) !== 1) throwError(state, "unacceptable YAML version of the document");
    state.directives.push({
      kind: "yaml",
      version: args[0]
    });
  } else if (name === "TAG") {
    if (args.length !== 2) throwError(state, "TAG directive accepts exactly two arguments");
    const [handle, prefix] = args;
    if (!PATTERN_TAG_HANDLE.test(handle)) throwError(state, "ill-formed tag handle (first argument) of the TAG directive");
    if (HAS_OWN.call(state.tagHandlers, handle)) throwError(state, `there is a previously declared suffix for "${handle}" tag handle`);
    if (!PATTERN_TAG_PREFIX.test(prefix)) throwError(state, "ill-formed tag prefix (second argument) of the TAG directive");
    state.tagHandlers[handle] = prefix;
    state.directives.push({
      kind: "tag",
      handle,
      prefix
    });
  }
  return true;
}
function readDocument(state) {
  state.directives = [];
  state.tagHandlers = /* @__PURE__ */ Object.create(null);
  let hasDirectives = false;
  skipSeparationSpace(state, true);
  while (readDirective(state)) {
    hasDirectives = true;
    skipSeparationSpace(state, true);
  }
  let explicitStart = false;
  let explicitEnd = false;
  let allowCompact = true;
  if (state.lineIndent === 0 && state.input.charCodeAt(state.position) === 45 && state.input.charCodeAt(state.position + 1) === 45 && state.input.charCodeAt(state.position + 2) === 45 && isWsOrEolOrEnd(state.input.charCodeAt(state.position + 3))) {
    explicitStart = true;
    const markerLine = state.line;
    state.position += 3;
    skipSeparationSpace(state, true);
    allowCompact = state.line > markerLine;
  } else if (hasDirectives) throwError(state, "directives end mark is expected");
  const documentEventIndex = state.events.length;
  if (!explicitStart && state.position === state.lineStart && state.input.charCodeAt(state.position) === 46 && testDocumentSeparator(state)) {
    state.position += 3;
    skipSeparationSpace(state, true);
    return;
  }
  addDocumentEvent(state, explicitStart, false);
  if (!parseNode(state, state.lineIndent - 1, CONTEXT_BLOCK_OUT, false, allowCompact, allowCompact)) addEmptyScalarEvent(state);
  skipSeparationSpace(state, true);
  if (state.position === state.lineStart && testDocumentSeparator(state)) {
    explicitEnd = state.input.charCodeAt(state.position) === 46;
    if (explicitEnd) {
      const markerLine = state.line;
      state.position += 3;
      skipSeparationSpace(state, true);
      if (state.line === markerLine && state.position < state.length) throwError(state, "end of the stream or a document separator is expected");
    }
  }
  const documentEvent = state.events[documentEventIndex];
  if (documentEvent?.type === EVENT_ID.DOCUMENT) documentEvent.explicitEnd = explicitEnd;
  addPopEvent(state);
  if (!explicitEnd && state.position < state.length && !testDocumentBoundary(state)) throwError(state, "end of the stream or a document separator is expected");
}
function parseEvents(input, options) {
  const length = input.length;
  const state = {
    ...DEFAULT_PARSER_OPTIONS,
    ...options,
    input: `${input}\0`,
    length,
    position: 0,
    line: 0,
    lineStart: 0,
    lineIndent: 0,
    firstTabInLine: -1,
    depth: 0,
    directives: [],
    tagHandlers: /* @__PURE__ */ Object.create(null),
    events: []
  };
  const nullpos = input.indexOf("\0");
  if (nullpos !== -1) YAMLException.throwAt(input, nullpos, "null byte is not allowed in input", state.filename);
  while (state.position < state.length) {
    skipByteOrderMark(state);
    skipSeparationSpace(state, true);
    if (state.position >= state.length) break;
    const documentStart = state.position;
    readDocument(state);
    if (state.position === documentStart)
      throwError(state, "can not read a document");
  }
  return state.events;
}
var DEFAULT_LOAD_OPTIONS = {
  ...DEFAULT_PARSER_OPTIONS,
  ...DEFAULT_CONSTRUCTOR_OPTIONS
};
function loadDocuments(input, options = {}) {
  const opts = {
    ...DEFAULT_LOAD_OPTIONS,
    ...options
  };
  const source = String(input);
  const PARSER_OPT_KEYS = Object.keys(DEFAULT_PARSER_OPTIONS);
  const CONSTRUCTOR_OPT_KEYS = Object.keys(DEFAULT_CONSTRUCTOR_OPTIONS);
  return constructFromEvents(parseEvents(source, pick(opts, PARSER_OPT_KEYS)), {
    ...pick(opts, CONSTRUCTOR_OPT_KEYS),
    source
  });
}
function load(input, options) {
  const documents = loadDocuments(input, options);
  if (documents.length === 0) throw new YAMLException("expected a document, but the input is empty");
  if (documents.length === 1) return documents[0];
  throw new YAMLException("expected a single document in the stream, but found more");
}
function hasBit(mask, bit) {
  return (mask & 1 << bit) !== 0;
}
var DEFAULT_SCALAR_STYLE_RULES = {
  applyQuoteFlowKeysOption,
  doubleQuoteForInvisibles,
  doubleQuoteWhitespaceOnly,
  applyForceQuotesOption,
  tryLongOrMultilineAsBlock,
  quoteInvalidPlain,
  fallbackToDoubleQuoted
};
function _preferredQuotedStyle(layout) {
  if (layout.presenterOptions.quoteStyle === "single" && hasBit(layout.allowedStylesMask, SCALAR_STYLE.SINGLE_QUOTED)) return SCALAR_STYLE.SINGLE_QUOTED;
  return SCALAR_STYLE.DOUBLE_QUOTED;
}
function applyQuoteFlowKeysOption(layout) {
  if (!layout.presenterOptions.quoteFlowKeys) return;
  if (!layout.isKey || !layout.flowOnly || layout.style !== SCALAR_STYLE.PLAIN) return;
  layout.style = SCALAR_STYLE.DOUBLE_QUOTED;
}
function doubleQuoteForInvisibles(layout) {
  if (layout.style === SCALAR_STYLE.PLAIN && /[\t\x7F-\xA0\u2028\u2029\uFEFF\uFFFE\uFFFF]/.test(layout.node.value)) layout.style = SCALAR_STYLE.DOUBLE_QUOTED;
}
function doubleQuoteWhitespaceOnly(layout) {
  if (layout.style === SCALAR_STYLE.PLAIN && /^\s+$/.test(layout.node.value)) layout.style = SCALAR_STYLE.DOUBLE_QUOTED;
}
function applyForceQuotesOption(layout) {
  if (!layout.presenterOptions.forceQuotes) return;
  if (layout.isKey || layout.style !== SCALAR_STYLE.PLAIN) return;
  if (layout.node.tag !== layout.presenterOptions.schema.defaultScalarTag.tagName) return;
  layout.style = layout.node.value.includes("\n") ? SCALAR_STYLE.DOUBLE_QUOTED : _preferredQuotedStyle(layout);
}
function tryLongOrMultilineAsBlock(layout) {
  if (layout.style !== SCALAR_STYLE.PLAIN || layout.isKey) return;
  const value = layout.node.value;
  const multiline = value.indexOf("\n") !== -1;
  if (!hasBit(layout.allowedStylesMask, SCALAR_STYLE.LITERAL_BLOCK)) {
    if (multiline) layout.style = SCALAR_STYLE.DOUBLE_QUOTED;
    return;
  }
  const w = layout.presenterOptions.lineWidth;
  if (w === -1) {
    if (multiline) layout.style = SCALAR_STYLE.LITERAL_BLOCK;
    return;
  }
  const availableWidth = Math.max(Math.min(w, 40), w - layout.shiftOfContent);
  let position = 0;
  let shouldFold = false;
  while (position <= value.length) {
    let lineEnd = value.length;
    const nextLineBreak = value.indexOf("\n", position);
    if (nextLineBreak !== -1) lineEnd = nextLineBreak;
    const line = value.slice(position, lineEnd);
    if (line.length > availableWidth && line[0] !== " " && / [^ \t]/.test(line)) shouldFold = true;
    if (nextLineBreak === -1) break;
    position = nextLineBreak + 1;
  }
  if (shouldFold) layout.style = SCALAR_STYLE.FOLDED_BLOCK;
  else if (multiline) layout.style = SCALAR_STYLE.LITERAL_BLOCK;
}
function quoteInvalidPlain(layout) {
  if (layout.style === SCALAR_STYLE.PLAIN && !hasBit(layout.allowedStylesMask, SCALAR_STYLE.PLAIN)) layout.style = _preferredQuotedStyle(layout);
}
function fallbackToDoubleQuoted(layout) {
  if (!hasBit(layout.allowedStylesMask, layout.style)) layout.style = SCALAR_STYLE.DOUBLE_QUOTED;
}
var SRC_C_PRINTABLE = "[\\x09\\x0A\\x0D\\x20-\\x7E\\x85\\xA0-\\uD7FF\\uE000-\\uFFFD\\u{10000}-\\u{10FFFF}]";
var SRC_B_CHAR = "[\\n\\r]";
var SRC_C_BYTE_ORDER_MARK = "\\uFEFF";
var SRC_S_WHITE = "[ \\t]";
var SRC_NB_CHAR = `(?:(?!(?:${SRC_B_CHAR}|${SRC_C_BYTE_ORDER_MARK}))${SRC_C_PRINTABLE})`;
var SRC_NS_CHAR = `(?:(?!${SRC_S_WHITE})${SRC_NB_CHAR})`;
var SRC_NB_JSON = "[\\x09\\x20-\\uD7FF\\uE000-\\uFFFF\\u{10000}-\\u{10FFFF}]";
var SRC_C_INDICATOR = "[-?:,\\[\\]{}#&*!|>'\"%@`]";
var SRC_C_FLOW_INDICATOR = "[,\\[\\]{}]";
var SRC_NS_PLAIN_SAFE_FLOW_OUT = SRC_NS_CHAR;
var SRC_NS_PLAIN_SAFE_FLOW_IN = `(?:(?!${SRC_C_FLOW_INDICATOR})${SRC_NS_CHAR})`;
var SRC_NS_PLAIN_FIRST_FLOW_OUT = `(?:(?:(?!${SRC_C_INDICATOR})${SRC_NS_CHAR})|[?:-](?=${SRC_NS_PLAIN_SAFE_FLOW_OUT}))`;
var SRC_NS_PLAIN_FIRST_FLOW_IN = `(?:(?:(?!${SRC_C_INDICATOR})${SRC_NS_CHAR})|[?:-](?=${SRC_NS_PLAIN_SAFE_FLOW_IN}))`;
var SRC_NS_PLAIN_CHAR_FLOW_OUT = `(?:(?:(?![:#])${SRC_NS_PLAIN_SAFE_FLOW_OUT})|:(?=${SRC_NS_PLAIN_SAFE_FLOW_OUT}))#*`;
var SRC_NS_PLAIN_CHAR_FLOW_IN = `(?:(?:(?![:#])${SRC_NS_PLAIN_SAFE_FLOW_IN})|:(?=${SRC_NS_PLAIN_SAFE_FLOW_IN}))#*`;
var SRC_NB_NS_PLAIN_IN_LINE_FLOW_OUT = `(?:${SRC_S_WHITE}*${SRC_NS_PLAIN_CHAR_FLOW_OUT})*`;
var SRC_NB_NS_PLAIN_IN_LINE_FLOW_IN = `(?:${SRC_S_WHITE}*${SRC_NS_PLAIN_CHAR_FLOW_IN})*`;
var SRC_NS_PLAIN_ONE_LINE_FLOW_OUT = `${SRC_NS_PLAIN_FIRST_FLOW_OUT}#*${SRC_NB_NS_PLAIN_IN_LINE_FLOW_OUT}`;
var SRC_NS_PLAIN_ONE_LINE_FLOW_IN = `${SRC_NS_PLAIN_FIRST_FLOW_IN}#*${SRC_NB_NS_PLAIN_IN_LINE_FLOW_IN}`;
var SRC_NS_PLAIN_ONE_LINE_BLOCK_KEY = SRC_NS_PLAIN_ONE_LINE_FLOW_OUT;
var SRC_NS_PLAIN_ONE_LINE_FLOW_KEY = SRC_NS_PLAIN_ONE_LINE_FLOW_IN;
var SRC_S_NS_PLAIN_NEXT_LINE_FLOW_OUT = `\\n+${SRC_NS_PLAIN_CHAR_FLOW_OUT}${SRC_NB_NS_PLAIN_IN_LINE_FLOW_OUT}`;
var SRC_S_NS_PLAIN_NEXT_LINE_FLOW_IN = `\\n+${SRC_NS_PLAIN_CHAR_FLOW_IN}${SRC_NB_NS_PLAIN_IN_LINE_FLOW_IN}`;
var SRC_NS_PLAIN_MULTI_LINE_FLOW_OUT = `${SRC_NS_PLAIN_ONE_LINE_FLOW_OUT}(?:${SRC_S_NS_PLAIN_NEXT_LINE_FLOW_OUT})*`;
var SRC_NS_PLAIN_MULTI_LINE_FLOW_IN = `${SRC_NS_PLAIN_ONE_LINE_FLOW_IN}(?:${SRC_S_NS_PLAIN_NEXT_LINE_FLOW_IN})*`;
var NS_PLAIN_FLOW_OUT = new RegExp(`^(?:${SRC_NS_PLAIN_MULTI_LINE_FLOW_OUT})$`, "u");
var NS_PLAIN_FLOW_IN = new RegExp(`^(?:${SRC_NS_PLAIN_MULTI_LINE_FLOW_IN})$`, "u");
var NS_PLAIN_BLOCK_KEY = new RegExp(`^(?:${SRC_NS_PLAIN_ONE_LINE_BLOCK_KEY})$`, "u");
var NS_PLAIN_FLOW_KEY = new RegExp(`^(?:${SRC_NS_PLAIN_ONE_LINE_FLOW_KEY})$`, "u");
var NB_SINGLE_ONE_LINE = new RegExp(`^(?:${SRC_NB_JSON})*$`, "u");
var NB_SINGLE_MULTI_LINE = new RegExp(`^(?:${SRC_NB_JSON}|\\n)*$`, "u");
var BLOCK_SCALAR_CONTENT = new RegExp(`^(?:${SRC_NB_CHAR}|\\n)*$`, "u");
var DEFAULT_PRESENTER_OPTIONS = {
  indent: 2,
  seqNoIndent: false,
  seqInlineFirst: true,
  lineWidth: 80,
  flowBracketPadding: false,
  flowSkipCommaSpace: false,
  flowSkipColonSpace: false,
  quoteFlowKeys: false,
  quoteStyle: "single",
  forceQuotes: false,
  scalarStyleRules: Object.keys(DEFAULT_SCALAR_STYLE_RULES).map((name) => Reflect.get(DEFAULT_SCALAR_STYLE_RULES, name)),
  tagBeforeAnchor: false
};
var DEFAULT_DUMP_OPTIONS = {
  ...DEFAULT_PRESENTER_OPTIONS,
  schema: DUMP_SCHEMA,
  skipInvalid: false,
  noRefs: false,
  flowLevel: -1,
  sortKeys: false,
  transform: () => {
  }
};
var EVENT_DOCUMENT = EVENT_ID.DOCUMENT;
var EVENT_SEQUENCE = EVENT_ID.SEQUENCE;
var EVENT_MAPPING = EVENT_ID.MAPPING;
var EVENT_SCALAR = EVENT_ID.SCALAR;
var EVENT_ALIAS = EVENT_ID.ALIAS;
var EVENT_POP = EVENT_ID.POP;
var SCALAR_STYLE_PLAIN = SCALAR_STYLE.PLAIN;
var SCALAR_STYLE_SINGLE_QUOTED = SCALAR_STYLE.SINGLE_QUOTED;
var SCALAR_STYLE_DOUBLE_QUOTED = SCALAR_STYLE.DOUBLE_QUOTED;
var SCALAR_STYLE_LITERAL_BLOCK = SCALAR_STYLE.LITERAL_BLOCK;
var SCALAR_STYLE_FOLDED_BLOCK = SCALAR_STYLE.FOLDED_BLOCK;
var COLLECTION_STYLE_BLOCK = COLLECTION_STYLE.BLOCK;
var COLLECTION_STYLE_FLOW = COLLECTION_STYLE.FLOW;
var CHOMPING_CLIP = CHOMPING_MODE.CLIP;
var CHOMPING_STRIP = CHOMPING_MODE.STRIP;
var CHOMPING_KEEP = CHOMPING_MODE.KEEP;

// src/skill-scripts/shared/task-frontmatter.ts
var MAX_FRONTMATTER_BYTES = 64 * 1024;
var OPENING_FENCE = /^---([^\r\n]*)\r?\n/;
var CLOSING_FENCE = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m;
var hasYamlContent = (block) => block.split(/\r?\n/).some((line) => {
  const trimmed = line.trim();
  return trimmed !== "" && !trimmed.startsWith("#");
});
var splitFrontmatter = (markdown) => {
  const offset = markdown.startsWith("\uFEFF") ? 1 : 0;
  const source = markdown.slice(offset);
  const opening = OPENING_FENCE.exec(source);
  if (!opening) return { kind: "none" };
  if ((opening[1] ?? "").trim() !== "") {
    return {
      kind: "invalid",
      reason: "Executable or non-YAML frontmatter is not supported."
    };
  }
  const rest = source.slice(opening[0].length);
  const closing = CLOSING_FENCE.exec(rest);
  if (!closing) {
    return { kind: "invalid", reason: "Frontmatter has no closing fence." };
  }
  return {
    kind: "block",
    text: rest.slice(0, closing.index),
    start: offset + opening[0].length,
    bodyStart: offset + opening[0].length + closing.index + closing[0].length
  };
};
var readYamlFrontmatter = (markdown) => {
  const block = splitFrontmatter(markdown);
  if (block.kind !== "block") return block;
  if (Buffer.byteLength(block.text, "utf8") > MAX_FRONTMATTER_BYTES) {
    return {
      kind: "invalid",
      reason: `Frontmatter exceeds the ${MAX_FRONTMATTER_BYTES}-byte limit.`
    };
  }
  if (!hasYamlContent(block.text)) return { kind: "data", data: {} };
  let parsed;
  try {
    parsed = load(block.text);
  } catch (error) {
    return {
      kind: "invalid",
      reason: `Frontmatter is not valid YAML: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`
    };
  }
  if (!isPlainRecord(parsed)) {
    return { kind: "invalid", reason: "Frontmatter must be a YAML mapping." };
  }
  return { kind: "data", data: parsed };
};

// src/skill-scripts/shared/workspace-configuration.ts
var WORKSPACE_CONFIG_RELPATH = path3.join("config", "config.yaml");
var parseWorkspaceConfiguration = (contents) => {
  try {
    return { kind: "document", document: hasYamlContent(contents) ? load(contents) : {} };
  } catch (error) {
    return { kind: "invalid", detail: `config.yaml is not valid YAML: ${errorMessage(error)}` };
  }
};

// src/skill-scripts/shared/code-review-configuration.ts
var loadCodeReviewConfiguration = (strikethrooRoot) => {
  const read = readContainedFile(strikethrooRoot, WORKSPACE_CONFIG_RELPATH);
  if ("error" in read) {
    if (read.error === "not-found") return { kind: "config", enabled: false };
    return { kind: "invalid", detail: `config.yaml could not be read: ${read.message}` };
  }
  const parsed = parseWorkspaceConfiguration(read.content);
  if (parsed.kind === "invalid") return parsed;
  const { document } = parsed;
  if (!isPlainRecord(document)) {
    return { kind: "invalid", detail: "config.yaml must be a YAML mapping." };
  }
  if (!Object.prototype.hasOwnProperty.call(document, "code_review")) {
    return { kind: "config", enabled: false };
  }
  const section = document.code_review;
  if (!isPlainRecord(section)) {
    return { kind: "invalid", detail: "config.yaml code_review must be a YAML mapping." };
  }
  const unsupported = unknownKeys(section, ["enabled"])[0];
  if (unsupported !== void 0) {
    return { kind: "invalid", detail: `config.yaml code_review.${unsupported} is not supported.` };
  }
  if (!Object.prototype.hasOwnProperty.call(section, "enabled")) {
    return { kind: "config", enabled: false };
  }
  if (typeof section.enabled !== "boolean") {
    return { kind: "invalid", detail: "config.yaml code_review.enabled must be a boolean." };
  }
  return { kind: "config", enabled: section.enabled };
};

// src/skill-scripts/shared/plan-resolve.ts
var path5 = __toESM(require("path"));

// src/skill-scripts/shared/plan-scan.ts
var fs5 = __toESM(require("fs"));
var path4 = __toESM(require("path"));

// src/skill-scripts/shared/frontmatter.ts
var parseInteger = (value) => {
  const number = typeof value === "number" ? value : typeof value === "string" && /^[+-]?\d+$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isSafeInteger(number) ? number : void 0;
};
var extractPlanId = (content, _filePath) => {
  const parsed = readYamlFrontmatter(content);
  const id = parsed.kind === "data" ? parseInteger(parsed.data.id) : void 0;
  return id !== void 0 && id >= 0 ? id : null;
};
var idFromName = (name) => parseInteger(/^(?:plan-)?(\d+)--/.exec(name)?.[1]) ?? null;

// src/skill-scripts/shared/plan-scan.ts
var discoverPlanId = (content, file) => {
  const id = extractPlanId(content, file);
  if (id !== null) return id;
  const name = path4.basename(file);
  if (!/^plan(?:-.*)?\.md$/.test(name) || splitFrontmatter(content).kind !== "block") return null;
  return idFromName(path4.basename(path4.dirname(file))) ?? idFromName(name);
};
var entriesOf = (dir) => {
  try {
    return fs5.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};
var scanPlanDir = (planDirPath, dirName, isArchive) => entriesOf(planDirPath).filter((e) => e.isFile() && e.name.endsWith(".md")).flatMap((e) => {
  const filePath = path4.join(planDirPath, e.name);
  const content = readTextOrNull(filePath);
  const id = content === null ? null : discoverPlanId(content, filePath);
  return id === null ? [] : [{ id, file: filePath, dir: planDirPath, isArchive, name: dirName }];
});
var getAllPlans = (taskManagerRoot) => {
  const sources = [
    { dir: path4.join(taskManagerRoot, "plans"), isArchive: false },
    { dir: path4.join(taskManagerRoot, "archive"), isArchive: true }
  ];
  return sources.flatMap(
    ({ dir, isArchive }) => entriesOf(dir).filter((e) => e.isDirectory()).flatMap((e) => scanPlanDir(path4.join(dir, e.name), e.name, isArchive))
  );
};

// src/skill-scripts/shared/plan-resolve.ts
var _classifyPlanInput = (input, isAbsolute3 = path5.isAbsolute) => {
  if (input === null || input === void 0 || input === "") return { kind: "invalid" };
  const candidate = String(input);
  if (isAbsolute3(candidate)) return { kind: "path", planFile: candidate };
  const planId = parseInt(candidate, 10);
  return Number.isNaN(planId) ? { kind: "invalid" } : { kind: "id", planId };
};
var checkStandardRootShortcut = (filePath) => {
  const planDir = path5.dirname(filePath);
  const parentDir = path5.dirname(planDir);
  const possibleRoot = path5.dirname(parentDir);
  const parentBase = path5.basename(parentDir);
  if (parentBase !== "plans" && parentBase !== "archive") return null;
  if (path5.basename(possibleRoot) !== "strikethroo") return null;
  const dotAiDir = path5.dirname(possibleRoot);
  if (path5.basename(dotAiDir) !== ".ai") return null;
  return isStrikethrooRootDir(possibleRoot, false) ? possibleRoot : null;
};
var discoverRootForPlanFile = (planFile) => checkStandardRootShortcut(planFile) ?? discoverStrikethrooRoot(path5.dirname(planFile));
var locateRootForPlanFile = (planFile) => {
  const root = discoverRootForPlanFile(planFile);
  if (root) checkWorkspaceSchema(root);
  return root;
};
var resolveByPath = (absolutePath) => {
  const content = readTextOrNull(absolutePath);
  if (content === null) return null;
  const planId = discoverPlanId(content, absolutePath);
  if (planId === null) return null;
  const tmRoot = locateRootForPlanFile(absolutePath);
  if (!tmRoot) return null;
  return {
    planFile: absolutePath,
    planDir: path5.dirname(absolutePath),
    strikethrooRoot: tmRoot,
    planId
  };
};
var resolveById = (planId, startPath) => {
  const tmRoot = findStrikethrooRoot(startPath);
  if (!tmRoot) return null;
  const match = getAllPlans(tmRoot).find((p) => p.id === planId);
  if (!match) return null;
  return {
    planFile: match.file,
    planDir: match.dir,
    strikethrooRoot: tmRoot,
    planId
  };
};
var discoverPlanWorkspace = (input, startPath = process.cwd()) => {
  const classified = _classifyPlanInput(input);
  return classified.kind === "path" ? discoverRootForPlanFile(classified.planFile) : discoverStrikethrooRoot(startPath);
};
var resolvePlan = (input, startPath = process.cwd()) => {
  const classified = _classifyPlanInput(input);
  switch (classified.kind) {
    case "path":
      return resolveByPath(classified.planFile);
    case "id":
      return resolveById(classified.planId, startPath);
    case "invalid":
      return null;
  }
};

// src/skill-scripts/shared/harness-availability.ts
var import_crypto3 = require("crypto");
var import_child_process4 = require("child_process");
var fs9 = __toESM(require("fs"));
var os = __toESM(require("os"));
var path9 = __toESM(require("path"));

// src/skill-scripts/shared/harness-configuration.ts
var import_crypto = require("crypto");
var fs6 = __toESM(require("fs"));
var path6 = __toESM(require("path"));
var HARNESS_CONFIGURATION_SECTION = "harnesses";
var HARNESS_CONFIGURATION_NORMALIZATION_VERSION = 1;
var hashHarnessCliArgs = (harness, cliArgs, normalizationVersion = HARNESS_CONFIGURATION_NORMALIZATION_VERSION) => (0, import_crypto.createHash)("sha256").update(JSON.stringify({ schema: normalizationVersion, harness, cliArgs }), "utf8").digest("hex");
var normalizeInvocation = (harness, cliArgs) => {
  const immutableArgs = Object.freeze([...cliArgs]);
  return Object.freeze({
    cliArgs: immutableArgs,
    cliArgsHash: hashHarnessCliArgs(harness, immutableArgs)
  });
};
var emptyConfiguration = () => Object.freeze(
  Object.fromEntries(
    SUPPORTED_HARNESSES.map((harness) => [harness, normalizeInvocation(harness, [])])
  )
);
var validateHarnessEntry = (harness, raw, errors) => {
  const entryPath = `config.yaml ${HARNESS_CONFIGURATION_SECTION}.${harness}`;
  if (!isObjectRecord(raw)) {
    errors.push(`${entryPath} must be a mapping.`);
    return null;
  }
  for (const key of unknownKeys(raw, ["cli_args"])) {
    errors.push(`${entryPath}.${key} is not supported.`);
  }
  if (!("cli_args" in raw)) return normalizeInvocation(harness, []);
  if (!Array.isArray(raw.cli_args)) {
    errors.push(`${entryPath}.cli_args must be an array of exact strings.`);
    return null;
  }
  const cliArgs = [];
  raw.cli_args.forEach((value, index) => {
    const valuePath = `${entryPath}.cli_args[${index}]`;
    if (typeof value !== "string" || value.length === 0) {
      errors.push(`${valuePath} must be a non-empty string.`);
      return;
    }
    if (value.includes("\0")) {
      errors.push(`${valuePath} must not contain a NUL character.`);
      return;
    }
    cliArgs.push(value);
  });
  return normalizeInvocation(harness, cliArgs);
};
var loadHarnessConfiguration = (strikethrooRoot) => {
  const configPath = path6.join(strikethrooRoot, WORKSPACE_CONFIG_RELPATH);
  let contents;
  try {
    contents = fs6.readFileSync(configPath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") {
      return { kind: "config", config: emptyConfiguration() };
    }
    return { kind: "invalid", errors: [`config.yaml could not be read: ${errorMessage(error)}`] };
  }
  const parsed = parseWorkspaceConfiguration(contents);
  if (parsed.kind === "invalid") return { kind: "invalid", errors: [parsed.detail] };
  const { document } = parsed;
  if (document === null || document === void 0) {
    return { kind: "config", config: emptyConfiguration() };
  }
  if (!isObjectRecord(document)) {
    return { kind: "invalid", errors: ["config.yaml must be a YAML mapping."] };
  }
  const section = document[HARNESS_CONFIGURATION_SECTION];
  if (section === null || section === void 0) {
    return { kind: "config", config: emptyConfiguration() };
  }
  if (!isObjectRecord(section)) {
    return {
      kind: "invalid",
      errors: [`config.yaml ${HARNESS_CONFIGURATION_SECTION} must be a YAML mapping.`]
    };
  }
  const errors = [];
  const supportedHarnesses = new Set(SUPPORTED_HARNESSES);
  for (const harness of Object.keys(section)) {
    if (!supportedHarnesses.has(harness)) {
      errors.push(`config.yaml ${HARNESS_CONFIGURATION_SECTION}.${harness} is not supported.`);
    }
  }
  const entries = {};
  for (const harness of SUPPORTED_HARNESSES) {
    if (!(harness in section)) {
      entries[harness] = normalizeInvocation(harness, []);
      continue;
    }
    const entry = validateHarnessEntry(harness, section[harness], errors);
    if (entry) entries[harness] = entry;
  }
  if (errors.length > 0) return { kind: "invalid", errors };
  return { kind: "config", config: Object.freeze(entries) };
};

// src/skill-scripts/shared/executable-resolution.ts
var fs7 = __toESM(require("fs"));
var path7 = __toESM(require("path"));
var DEFAULT_PATHEXT = ".EXE;.CMD;.BAT;.COM";
var hasPathSeparator = (executable) => /[\\/]/.test(executable);
var resolveExecutablePath = (executable, environment = {}) => {
  const env = environment.env ?? process.env;
  const platform = environment.platform ?? process.platform;
  const win32 = platform === "win32";
  const suffixes = win32 ? ["", ...(env.PATHEXT ?? DEFAULT_PATHEXT).split(";").filter(Boolean)] : [""];
  const directories = hasPathSeparator(executable) ? [""] : (env.PATH ?? "").split(path7.delimiter).filter(Boolean);
  const mode = win32 ? fs7.constants.F_OK : fs7.constants.X_OK;
  for (const directory of directories) {
    for (const suffix of suffixes) {
      const candidate = path7.resolve(directory, `${executable}${suffix}`);
      try {
        fs7.accessSync(candidate, mode);
        if (fs7.statSync(candidate).isFile()) return fs7.realpathSync(candidate);
      } catch {
      }
    }
  }
  return null;
};
var executableResolves = (executable, environment) => resolveExecutablePath(executable, environment) !== null;

// src/skill-scripts/shared/external-dispatch.ts
var import_child_process2 = require("child_process");

// src/skill-scripts/shared/review-session-policy.ts
var REVIEW_SESSION_POLICY_VERSION = 1;
var REVIEW_SESSION_POLICIES = Object.freeze({
  // `claude -p` starts a new session. `-c -p` and `-r <id>` continue one.
  claude: {
    freshSessionArgv: [],
    rejectedFlags: [
      "--continue",
      "-c",
      "--resume",
      "-r",
      "--session-id",
      "--fork-session",
      "--from-pr",
      "--teleport",
      // With a session ID or URL, `--cloud` queues into an existing session.
      // `--remote` is its deprecated alias, including that form.
      "--cloud",
      "--remote"
    ],
    rejectedSubcommands: [],
    sessionEnvironment: [
      "CLAUDECODE",
      "CLAUDE_CODE_CHILD_SESSION",
      "CLAUDE_CODE_SESSION_ID",
      "CLAUDE_CODE_BRIDGE_SESSION_ID",
      "CLAUDE_CODE_REMOTE_SESSION_ID",
      "CLAUDE_CODE_MESSAGING_SOCKET",
      "CLAUDE_CODE_MESSAGING_TOKEN",
      "CLAUDE_CODE_SESSION_ATTENDED",
      "CLAUDE_CODE_ENTRYPOINT",
      "CLAUDE_PID"
    ]
  },
  // `codex exec` starts a new session. `exec resume` and `exec fork` reuse one.
  codex: {
    freshSessionArgv: [],
    rejectedFlags: [],
    rejectedSubcommands: ["resume", "fork"],
    sessionEnvironment: ["CODEX_THREAD_ID"]
  },
  // `cursor-agent --print` starts a new chat. `--continue` is `--resume=-1`.
  cursor: {
    freshSessionArgv: [],
    rejectedFlags: ["--resume", "--continue"],
    rejectedSubcommands: ["resume", "ls", "persist"],
    sessionEnvironment: [
      "CURSOR_CONVERSATION_ID",
      "CURSOR_REQUEST_ID",
      "CURSOR_AGENT_STORE_FILES_DIR",
      "CURSOR_AGENT_STORE_SHARED_PATHS",
      "CURSOR_AGENT_CHAT_ID"
    ]
  },
  // `gemini --prompt` starts a new session. The list and delete flags act on
  // stored sessions and exit, so no review runs.
  gemini: {
    freshSessionArgv: [],
    rejectedFlags: ["--resume", "-r", "--list-sessions", "--delete-session"],
    rejectedSubcommands: [],
    sessionEnvironment: ["GEMINI_CLI_IN_SHELL", "GEMINI_CLI_NESTED_SESSION"]
  },
  // `copilot -p` starts a new session. `--session-id` resumes a matching one.
  copilot: {
    freshSessionArgv: [],
    rejectedFlags: ["--resume", "-r", "--continue", "--session-id", "--connect"],
    rejectedSubcommands: [],
    sessionEnvironment: []
  },
  // `opencode run` starts a new session. `--attach` (v1) connects the run to
  // a running server that can hold the implementer's session.
  opencode: {
    freshSessionArgv: [],
    rejectedFlags: ["--continue", "-c", "--session", "-s", "--fork", "--attach"],
    rejectedSubcommands: [],
    sessionEnvironment: ["OPENCODE_SESSION_ID"]
  }
});
assertCoversHarnesses(REVIEW_SESSION_POLICIES, "Review session policy");
var REVIEW_SESSION_ENVIRONMENT = new Set(
  SUPPORTED_HARNESSES.flatMap((harness) => REVIEW_SESSION_POLICIES[harness].sessionEnvironment)
);
var shortOptionGroup = (element) => element.startsWith("-") && !element.startsWith("--") ? element.slice(1).split("=")[0] : "";
var matchesFlag = (element, flag) => element === flag || (flag.startsWith("--") ? element.startsWith(`${flag}=`) : shortOptionGroup(element).includes(flag.slice(1)));
var reusesSession = (policy, element) => policy.rejectedSubcommands.includes(element) || policy.rejectedFlags.some((flag) => matchesFlag(element, flag));
var validateReviewCliArgs = (harness, cliArgs) => {
  if (!Object.prototype.hasOwnProperty.call(REVIEW_SESSION_POLICIES, harness)) {
    return {
      ok: false,
      detail: `No clean review session policy is registered for ${harness}.`
    };
  }
  const policy = REVIEW_SESSION_POLICIES[harness];
  const index = cliArgs.findIndex((element) => reusesSession(policy, element));
  if (index === -1) return { ok: true };
  return {
    ok: false,
    detail: `${harness} cannot start a clean review session. config.yaml harnesses.${harness}.cli_args[${index}] is "${cliArgs[index]}". This argument can make ${harness} use an existing session instead of a new one. Strikethroo does not remove configured arguments silently. Remove it to get a clean review session.`
  };
};
var buildReviewEnvironment = (parent = process.env) => {
  const environment = {};
  for (const [name, value] of Object.entries(parent)) {
    if (!REVIEW_SESSION_ENVIRONMENT.has(name)) environment[name] = value;
  }
  return environment;
};

// src/skill-scripts/shared/external-dispatch.ts
var adapter = (executable, authenticationArgv, modeArgv, optionArgv) => ({
  executable,
  authenticationArgv: () => [...authenticationArgv],
  buildCommand: (request) => ({
    executable,
    argv: [
      ...modeArgv,
      ...request.freshSessionArgv ?? [],
      ...request.cliArgs,
      ...optionArgv(request)
    ],
    cwd: request.workspace,
    stdin: request.prompt
  })
});
var modelArgv = (model) => model === void 0 ? [] : ["--model", model];
var EXTERNAL_HARNESS_ADAPTERS = {
  claude: adapter("claude", ["auth", "status"], ["-p"], (request) => [
    ...modelArgv(request.model),
    ...request.reasoningEffort === void 0 ? [] : ["--effort", request.reasoningEffort]
  ]),
  codex: adapter("codex", ["login", "status"], ["exec"], (request) => [
    ...modelArgv(request.model),
    ...request.reasoningEffort === void 0 ? [] : ["--config", `model_reasoning_effort=${request.reasoningEffort}`],
    "-"
  ]),
  cursor: adapter("cursor-agent", ["status"], ["--print"], (request) => modelArgv(request.model)),
  // Gemini and Copilot require an empty prompt argument.
  gemini: adapter(
    "gemini",
    ["auth", "status"],
    ["--prompt", ""],
    (request) => modelArgv(request.model)
  ),
  copilot: adapter("copilot", ["auth", "status"], ["-p", ""], (request) => modelArgv(request.model)),
  opencode: adapter("opencode", ["auth", "list"], ["run"], (request) => [
    ...modelArgv(request.model),
    ...request.reasoningEffort === void 0 ? [] : ["--variant", request.reasoningEffort],
    "-"
  ])
};
assertCoversHarnesses(EXTERNAL_HARNESS_ADAPTERS, "External harness adapter");
var buildReviewCommand = (request) => {
  const cleanSession = validateReviewCliArgs(request.harness, request.cliArgs ?? []);
  if (!cleanSession.ok) throw new Error(cleanSession.detail);
  return {
    ...EXTERNAL_HARNESS_ADAPTERS[request.harness].buildCommand({
      cliArgs: request.cliArgs ?? [],
      freshSessionArgv: REVIEW_SESSION_POLICIES[request.harness].freshSessionArgv,
      workspace: request.workspace,
      prompt: request.prompt
    }),
    env: buildReviewEnvironment()
  };
};
var CAPTURED_STDOUT_LIMIT = 262144;
var AUTHENTICATION_TIMEOUT_MS = 3e4;
var runProcess = (command, outputMode, timeoutMs) => new Promise((resolve5, reject) => {
  const { executable, argv, cwd, stdin, env } = command;
  const child = (0, import_child_process2.spawn)(executable, argv, {
    cwd,
    shell: false,
    ...env ? { env } : {},
    stdio: [
      stdin === void 0 ? "ignore" : "pipe",
      outputMode === "capture" ? "pipe" : outputMode,
      outputMode === "ignore" ? "ignore" : "inherit"
    ]
  });
  let settled = false;
  let timer;
  const finish = (complete) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    complete();
  };
  const fail2 = (error) => finish(() => reject(error));
  if (timeoutMs !== void 0) {
    timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(() => resolve5({ exitCode: 1, timedOut: true }));
    }, timeoutMs);
  }
  let captured = "";
  if (outputMode === "capture") {
    child.stdout.setEncoding("utf8");
    child.stdout.once("error", fail2);
    child.stdout.on("data", (chunk) => {
      process.stderr.write(chunk);
      captured = (captured + chunk).slice(-CAPTURED_STDOUT_LIMIT);
    });
  }
  child.once("error", fail2);
  child.once("close", (code) => {
    finish(
      () => resolve5({
        exitCode: code ?? 1,
        ...outputMode === "capture" ? { stdout: captured } : {}
      })
    );
  });
  if (stdin !== void 0) {
    child.stdin.once("error", fail2);
    try {
      child.stdin.end(stdin);
    } catch (error) {
      fail2(error instanceof Error ? error : new Error(String(error)));
    }
  }
});
var authenticateHarness = async (commandSpec, adapter2, timeoutMs = AUTHENTICATION_TIMEOUT_MS) => {
  const executable = commandSpec.executable;
  try {
    const result = await runProcess(
      {
        executable,
        argv: adapter2.authenticationArgv(),
        cwd: commandSpec.cwd,
        env: commandSpec.env
      },
      "ignore",
      timeoutMs
    );
    if (result.timedOut === true) {
      return {
        ok: false,
        detail: `${executable} authentication check timed out after ${timeoutMs} ms and was terminated.`
      };
    }
    return result.exitCode === 0 ? { ok: true } : {
      ok: false,
      detail: `${executable} authentication check failed: exited ${result.exitCode}.`
    };
  } catch (error) {
    const code = error.code;
    return {
      ok: false,
      detail: `${executable} authentication check could not launch${code === void 0 ? "" : ` (${code})`}: ${errorMessage(error)}`
    };
  }
};
var dependencies = {
  executableExists: executableResolves,
  authenticate: authenticateHarness,
  launch: (commandSpec, options) => runProcess(commandSpec, options?.captureStdout === true ? "capture" : "inherit")
};
var dispatch = async (harness, reasoningEffort, buildCommand, overrides, label, captureStdout = false) => {
  const active = { ...dependencies, ...overrides };
  const adapter2 = EXTERNAL_HARNESS_ADAPTERS[harness];
  if (reasoningEffort !== void 0 && (harness === "cursor" || harness === "gemini" || harness === "copilot")) {
    return {
      kind: "fallback",
      reason: "unsupported-reasoning-effort",
      detail: `${harness} does not support a generic reasoning_effort override.`
    };
  }
  const executable = adapter2.executable;
  if (!active.executableExists(executable)) {
    return {
      kind: "fallback",
      reason: "executable-unavailable",
      detail: `${executable} is unavailable.`
    };
  }
  const commandSpec = buildCommand();
  const authentication = await active.authenticate(commandSpec, adapter2);
  if (!authentication.ok) {
    return {
      kind: "fallback",
      reason: "authentication-failed",
      detail: authentication.detail ?? `${adapter2.executable} authentication check failed.`
    };
  }
  try {
    const launched = await active.launch(commandSpec, { captureStdout });
    const stdout = launched.stdout === void 0 ? {} : { stdout: launched.stdout };
    return launched.exitCode === 0 ? { kind: "launched-success", exitCode: 0, ...stdout } : { kind: "launched-failure", exitCode: launched.exitCode, ...stdout };
  } catch (error) {
    return {
      kind: "infrastructure-failure",
      detail: `External ${label} process failed: ${errorMessage(error)}`
    };
  }
};
var dispatchReview = async (request, overrides = {}) => {
  const cleanSession = validateReviewCliArgs(request.harness, request.cliArgs ?? []);
  if (!cleanSession.ok) {
    return { kind: "fallback", reason: "clean-session-unavailable", detail: cleanSession.detail };
  }
  return dispatch(
    request.harness,
    void 0,
    () => buildReviewCommand(request),
    overrides,
    "review",
    true
  );
};

// src/skill-scripts/shared/model-aliases.ts
var import_child_process3 = require("child_process");
var import_crypto2 = require("crypto");
var fs8 = __toESM(require("fs"));
var path8 = __toESM(require("path"));
var MODEL_MAP_SOURCES = /* @__PURE__ */ new Set([
  "list",
  "knowledge",
  "none"
]);
var NATIVE_ALIAS_HARNESSES = /* @__PURE__ */ new Set(["claude"]);
var MODEL_MAP_FILE = "strikethroo-models.json";
var MODEL_MAP_VERSION = 5;
var MAX_MODEL_MAP_BYTES = 256 * 1024;
var MAX_LISTED_MODELS = 2e3;
var DIRECT_MODEL_LIST_TIMEOUT_MS = 1e4;
var DIRECT_MODEL_LIST_MAX_BYTES = 16 * 1024 * 1024;
var MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/@+=,[\]-]{0,199}$/;
var ESC = String.fromCharCode(27);
var BEL = String.fromCharCode(7);
var ANSI_ESCAPE_PATTERN = new RegExp(
  `${ESC}(?:\\[[0-9;?]*[ -/]*[@-~]|\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\))`,
  "g"
);
var CURSOR_MODEL_LINE_PATTERN = /^\s*(\S+)\s+-\s+\S/;
var NUMERIC_VERSION_TOKEN = /^\d+(?:\.\d+)*$/;
var FOUR_DIGIT_YEAR_TOKEN = /^\d{4,}$/;
var isVersionToken = (token) => NUMERIC_VERSION_TOKEN.test(token) && !FOUR_DIGIT_YEAR_TOKEN.test(token);
var modelRequestKey = (request) => JSON.stringify([request.model, request.reasoningEffort ?? null]);
var mergeModelRequests = (...groups) => {
  const requests = /* @__PURE__ */ new Map();
  for (const request of groups.flat()) requests.set(modelRequestKey(request), request);
  return [...requests.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, request]) => request);
};
var modelRequestsHash = (requests) => (0, import_crypto2.createHash)("sha256").update(JSON.stringify({ version: MODEL_MAP_VERSION, requests: requests.map(modelRequestKey) })).digest("hex");
var modelMappingPrompt = (harness, requests) => [
  "",
  DIRECT_MODEL_LISTERS[harness] === void 0 ? "Then run the command your harness provides to list the models you can use, such as its model-list subcommand or flag. Do not guess the list." : `Then run \`${DIRECT_MODEL_LISTERS[harness].command}\` to list the models you can use. If that command fails, find the model-list command your harness provides. Do not guess the list.`,
  `Create ${MODEL_MAP_FILE} in the current workspace with JSON of this exact shape:`,
  '{"listCommand": "<the command you ran>", "models": ["<every model id it printed>"], "aliases": {"<request number>": "<one id from models>"}}',
  'Map each request below to exactly one id from "models". A request names an exact id or a model family. For a family, choose the newest version in that family. When the ids encode a reasoning effort, choose the id with the requested effort, or with the effort the name ends with, such as "-xhigh". Leave out a request you cannot map.',
  'If you cannot list the models, set "listCommand" to "" and "models" to [], and map each request from what you know about the model ids your harness accepts. Map an exact id to itself. Leave out a request you are not sure of.',
  "Requests:",
  ...requests.map(
    (request, index) => `${index + 1}: ${JSON.stringify(request.model)}` + (request.reasoningEffort === void 0 ? "" : `, reasoning effort ${JSON.stringify(request.reasoningEffort)}`)
  ),
  ""
].join("\n");
var isModelId = (value) => typeof value === "string" && MODEL_ID_PATTERN.test(value);
var extractModelId = (entry) => {
  if (typeof entry === "string") return entry;
  if (isObjectRecord(entry)) return entry.slug ?? entry.id;
  return void 0;
};
var NO_ANSWER = { source: "none", resolved: {} };
var parseCodexModelsOutput = (stdout) => {
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return null;
  }
  const rawModels = Array.isArray(parsed) ? parsed : isObjectRecord(parsed) && Array.isArray(parsed.models) ? parsed.models : null;
  if (!rawModels) return null;
  const entries = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of rawModels.slice(0, MAX_LISTED_MODELS)) {
    const id = extractModelId(item);
    if (!isModelId(id) || seen.has(id)) continue;
    seen.add(id);
    const visible = isObjectRecord(item) ? item.visibility !== "hide" : true;
    const priority = isObjectRecord(item) && typeof item.priority === "number" && Number.isFinite(item.priority) ? item.priority : void 0;
    entries.push(priority === void 0 ? { id, visible } : { id, visible, priority });
  }
  return entries.length > 0 ? entries : null;
};
var parseCursorModelsOutput = (stdout) => {
  const clean = stdout.replace(ANSI_ESCAPE_PATTERN, "");
  const entries = [];
  const seen = /* @__PURE__ */ new Set();
  for (const line of clean.split(/\r?\n/)) {
    const match = CURSOR_MODEL_LINE_PATTERN.exec(line);
    if (!match) continue;
    const id = match[1];
    if (!isModelId(id) || seen.has(id)) continue;
    seen.add(id);
    entries.push({ id, visible: true });
    if (entries.length >= MAX_LISTED_MODELS) break;
  }
  return entries.length > 0 ? entries : null;
};
var DIRECT_MODEL_LISTERS = {
  codex: {
    command: "codex debug models",
    argv: ["debug", "models"],
    parse: parseCodexModelsOutput
  },
  cursor: {
    command: "cursor-agent --list-models",
    argv: ["--list-models"],
    parse: parseCursorModelsOutput
  }
};
var listHarnessModels = (harness, executable, options = {}) => {
  if (NATIVE_ALIAS_HARNESSES.has(harness)) return Promise.resolve(null);
  const spec = DIRECT_MODEL_LISTERS[harness];
  if (!spec) return Promise.resolve(null);
  const timeoutMs = options.timeoutMs ?? DIRECT_MODEL_LIST_TIMEOUT_MS;
  return new Promise((resolve5) => {
    let settled = false;
    let totalBytes = 0;
    const chunks = [];
    const child = (0, import_child_process3.spawn)(executable, [...spec.argv], {
      ...options.cwd ? { cwd: options.cwd } : {},
      shell: false,
      stdio: ["ignore", "pipe", "ignore"]
    });
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve5(result);
    };
    const abort = () => {
      child.kill("SIGKILL");
      child.stdout?.destroy();
      finish(null);
    };
    const timer = setTimeout(abort, timeoutMs);
    child.stdout?.on("data", (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > DIRECT_MODEL_LIST_MAX_BYTES) {
        abort();
        return;
      }
      chunks.push(chunk);
    });
    child.once("error", () => finish(null));
    child.once("close", (code) => {
      finish(code === 0 ? spec.parse(Buffer.concat(chunks).toString("utf8")) : null);
    });
  });
};
var parseModelFamily = (id) => {
  const slash = id.lastIndexOf("/");
  const prefix = slash === -1 ? "" : id.slice(0, slash + 1);
  const rest = slash === -1 ? id : id.slice(slash + 1);
  const bracketIndex = rest.indexOf("[");
  const base = bracketIndex === -1 ? rest : rest.slice(0, bracketIndex);
  const bracket = bracketIndex === -1 ? "" : rest.slice(bracketIndex);
  const tokens = base.split("-");
  const versionStart = tokens.findIndex((token, index) => index >= 1 && isVersionToken(token));
  if (versionStart === -1) {
    return { family: id.toLowerCase(), version: null };
  }
  const version = [];
  let versionEnd = versionStart;
  while (versionEnd < tokens.length && isVersionToken(tokens[versionEnd])) {
    for (const part of tokens[versionEnd].split(".")) {
      version.push(Number.parseInt(part, 10));
    }
    versionEnd += 1;
  }
  const familyTokens = [...tokens.slice(0, versionStart), ...tokens.slice(versionEnd)];
  return {
    family: `${prefix}${familyTokens.join("-")}${bracket}`.toLowerCase(),
    version
  };
};
var compareVersions = (a, b) => {
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
};
var matchModelFromList = (entries, request) => {
  const exact = entries.find((entry) => entry.id === request.model);
  if (exact) return exact.id;
  const lowerModel = request.model.toLowerCase();
  const caseInsensitiveExact = entries.find((entry) => entry.visible && entry.id.toLowerCase() === lowerModel) ?? entries.find((entry) => entry.id.toLowerCase() === lowerModel);
  if (caseInsensitiveExact) return caseInsensitiveExact.id;
  if (parseModelFamily(request.model).version !== null) return void 0;
  const indexed = entries.map((entry, order) => ({
    entry,
    order,
    parsed: parseModelFamily(entry.id)
  }));
  const pickBestForFamily = (targetFamily) => {
    const matches = indexed.filter(
      (item) => item.parsed.version !== null && item.parsed.family === targetFamily
    );
    if (matches.length === 0) return void 0;
    const pool = matches.some((item) => item.entry.visible) ? matches.filter((item) => item.entry.visible) : matches;
    pool.sort((a, b) => {
      const versionDiff = compareVersions(b.parsed.version, a.parsed.version);
      if (versionDiff !== 0) return versionDiff;
      const priorityA = a.entry.priority ?? Number.POSITIVE_INFINITY;
      const priorityB = b.entry.priority ?? Number.POSITIVE_INFINITY;
      if (priorityA !== priorityB) return priorityA - priorityB;
      return a.order - b.order;
    });
    return pool[0].entry.id;
  };
  if (request.reasoningEffort !== void 0) {
    const withEffort = pickBestForFamily(`${lowerModel}-${request.reasoningEffort.toLowerCase()}`);
    if (withEffort !== void 0) return withEffort;
  }
  return pickBestForFamily(lowerModel);
};
var resolveModelsFromList = (entries, requests) => {
  const resolved = {};
  for (const request of requests) {
    const matched = matchModelFromList(entries, request);
    if (matched !== void 0) resolved[modelRequestKey(request)] = matched;
  }
  return { source: "list", resolved };
};
var parseModelMapping = (content, requests) => {
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    return NO_ANSWER;
  }
  if (!isObjectRecord(parsed)) return NO_ANSWER;
  const models = Array.isArray(parsed.models) ? parsed.models : [];
  const listed = new Set(models.slice(0, MAX_LISTED_MODELS).map(extractModelId).filter(isModelId));
  const aliases = isObjectRecord(parsed.aliases) ? parsed.aliases : {};
  const fromList = listed.size > 0;
  const resolved = {};
  requests.forEach((request, index) => {
    const indexedAlias = aliases[String(index + 1)];
    const unique = requests.filter((other) => other.model === request.model).length === 1;
    const namedAlias = indexedAlias === void 0 && unique ? aliases[request.model] : void 0;
    const candidate = listed.has(request.model) ? request.model : indexedAlias ?? namedAlias;
    if (isModelId(candidate) && (!fromList || listed.has(candidate))) {
      resolved[modelRequestKey(request)] = candidate;
    }
  });
  return { source: fromList ? "list" : "knowledge", resolved };
};
var readModelMapping = (workspace, requests) => {
  const target = path8.join(workspace, MODEL_MAP_FILE);
  try {
    const stats = fs8.lstatSync(target);
    if (!stats.isFile() || stats.size > MAX_MODEL_MAP_BYTES) return NO_ANSWER;
    return parseModelMapping(fs8.readFileSync(target, "utf8"), requests);
  } catch {
    return NO_ANSWER;
  }
};
var isModelMap = (value) => isObjectRecord(value) && MODEL_MAP_SOURCES.has(value.source) && isObjectRecord(value.resolved) && Object.values(value.resolved).every(isModelId);
var resolveModel = (harness, map, request) => {
  if (NATIVE_ALIAS_HARNESSES.has(harness) || map === void 0) {
    return { kind: "pass-through", model: request.model };
  }
  const model = map.resolved[modelRequestKey(request)];
  if (model !== void 0) return { kind: "resolved", model, verified: map.source === "list" };
  if (map.source !== "list") return { kind: "pass-through", model: request.model };
  return {
    kind: "unresolved",
    detail: `model "${request.model}" is not in the ${harness} model list and could not be mapped`
  };
};

// src/skill-scripts/shared/cli-args-models.ts
var MODEL_OPTION_SYNTAX = {
  claude: { flags: ["--model"], configFlags: [] },
  codex: { flags: ["--model", "-m"], configFlags: ["--config", "-c"] },
  cursor: { flags: ["--model"], configFlags: [] },
  gemini: { flags: ["--model", "-m"], configFlags: [] },
  copilot: { flags: ["--model"], configFlags: [] },
  opencode: { flags: ["--model", "-m"], configFlags: [] }
};
var MODEL_SETTING_PATTERN = /^model\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))$/;
var parseSetting = (value) => {
  const match = MODEL_SETTING_PATTERN.exec(value);
  if (!match) return void 0;
  const quote = match[1] !== void 0 ? '"' : match[2] !== void 0 ? "'" : "";
  return {
    model: match[1] ?? match[2] ?? match[3],
    render: (model) => `model=${quote}${model}${quote}`
  };
};
var optionAt = (syntax, cliArgs, index) => {
  const element = cliArgs[index];
  const equals = element.startsWith("--") ? element.indexOf("=") : -1;
  const [flag, value, span] = equals === -1 ? [element, cliArgs[index + 1], 2] : [element.slice(0, equals), element.slice(equals + 1), 1];
  if (value === void 0) return void 0;
  const elements = (rendered) => span === 2 ? [flag, rendered] : [`${flag}=${rendered}`];
  if (syntax.flags.includes(flag)) {
    return { start: index, span, model: value, render: (model) => elements(model) };
  }
  const setting = syntax.configFlags.includes(flag) ? parseSetting(value) : void 0;
  return setting ? { start: index, span, model: setting.model, render: (model) => elements(setting.render(model)) } : void 0;
};
var findModelOptions = (harness, cliArgs) => {
  const syntax = MODEL_OPTION_SYNTAX[harness];
  const options = [];
  for (let index = 0; index < cliArgs.length; index += 1) {
    const option = optionAt(syntax, cliArgs, index);
    if (!option) continue;
    if (isModelId(option.model)) options.push(option);
    index += option.span - 1;
  }
  return options;
};
var rewrite = (cliArgs, options, replace) => {
  const result = [];
  let index = 0;
  for (const option of options) {
    result.push(...cliArgs.slice(index, option.start), ...replace(option));
    index = option.start + option.span;
  }
  result.push(...cliArgs.slice(index));
  return result;
};
var cliArgsModelRequests = (harness, cliArgs) => NATIVE_ALIAS_HARNESSES.has(harness) ? [] : findModelOptions(harness, cliArgs).map((option) => ({ model: option.model }));
var withoutModelOptions = (harness, cliArgs) => NATIVE_ALIAS_HARNESSES.has(harness) ? [...cliArgs] : rewrite(cliArgs, findModelOptions(harness, cliArgs), () => []);
var resolveCliArgs = (harness, cliArgs, map) => {
  if (NATIVE_ALIAS_HARNESSES.has(harness)) {
    return { kind: "resolved", cliArgs: [...cliArgs], verified: true };
  }
  const options = findModelOptions(harness, cliArgs);
  const models = [];
  let verified = true;
  for (const option of options) {
    const resolution = resolveModel(harness, map, { model: option.model });
    if (resolution.kind === "unresolved") {
      return {
        kind: "unresolved",
        detail: `harnesses.${harness}.cli_args: ${resolution.detail}`
      };
    }
    if (resolution.kind === "resolved" && !resolution.verified) verified = false;
    models.push(resolution.model);
  }
  let next = 0;
  return {
    kind: "resolved",
    cliArgs: rewrite(cliArgs, options, (option) => option.render(models[next++])),
    verified
  };
};

// src/skill-scripts/shared/harness-availability.ts
var AVAILABILITY_REGISTRY_VERSION = 8;
var AVAILABLE_TTL_MS = 30 * 60 * 1e3;
var UNAVAILABLE_TTL_MS = 5 * 60 * 1e3;
var PROBE_TIMEOUT_MS = 2e4;
var MODEL_MAPPING_PROBE_TIMEOUT_MS = 9e4;
var AVAILABILITY_CACHE_RELATIVE_PATH = path9.join("runtime", "harness-availability.json");
var CACHE_VERSION = 2;
var runProbe = (command, timeoutMs) => new Promise((resolve5) => {
  let stdout = "";
  let stderr = "";
  let settled = false;
  let timedOut = false;
  const finish = (result) => {
    if (settled) return;
    settled = true;
    resolve5(result);
  };
  const child = (0, import_child_process4.spawn)(command.executable, command.argv, {
    cwd: command.cwd,
    shell: false,
    ...command.env ? { env: command.env } : {},
    stdio: ["pipe", "pipe", "pipe"]
  });
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", (chunk) => {
    stdout = (stdout + chunk).slice(-4096);
  });
  child.stderr?.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-4096);
  });
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
    child.stdout?.destroy();
    child.stderr?.destroy();
    finish({ exitCode: 1, timedOut, stdout, stderr });
  }, timeoutMs);
  child.once("error", (error) => {
    clearTimeout(timer);
    finish({ exitCode: 1, timedOut, stdout, stderr, error: error.message });
  });
  child.once("close", (code) => {
    clearTimeout(timer);
    finish({ exitCode: code ?? 1, timedOut, stdout, stderr });
  });
  child.stdin?.on("error", () => void 0);
  child.stdin?.end(command.stdin);
});
var probeFailureReason = (probe, timeoutMs) => {
  const reason = probe.timedOut ? `Harness readiness check timed out after ${timeoutMs} ms.` : probe.error ? `Harness readiness check could not launch: ${probe.error}` : probe.exitCode !== 0 ? `Harness readiness check exited ${probe.exitCode}.` : "Harness exited 0 but did not create the required readiness file with the expected content.";
  const diagnostics = [
    probe.stderr?.trim() ? `stderr: ${probe.stderr.trim().slice(-4096)}` : "",
    probe.stdout?.trim() ? `stdout: ${probe.stdout.trim().slice(-4096)}` : ""
  ].filter(Boolean);
  return [reason, ...diagnostics].join(" ");
};
var defaultDependencies = {
  now: Date.now,
  resolveExecutable: resolveExecutablePath,
  runProbe,
  listModels: (harness, executable, cwd) => listHarnessModels(harness, executable, { cwd })
};
var isHarness = (value) => typeof value === "string" && SUPPORTED_HARNESSES.includes(value);
var isCacheEntry = (entry) => isObjectRecord(entry) && typeof entry.key === "string" && isHarness(entry.harness) && typeof entry.available === "boolean" && typeof entry.observedAt === "number" && Number.isFinite(entry.observedAt) && typeof entry.expiresAt === "number" && Number.isFinite(entry.expiresAt) && typeof entry.reason === "string" && (entry.models === void 0 || isModelMap(entry.models));
var emptyCache = () => ({ version: CACHE_VERSION, entries: [] });
var readCache = (cachePath) => {
  try {
    const parsed = JSON.parse(fs9.readFileSync(cachePath, "utf8"));
    if (!isObjectRecord(parsed) || parsed.version !== CACHE_VERSION) return emptyCache();
    if (!Array.isArray(parsed.entries)) return emptyCache();
    return { version: CACHE_VERSION, entries: parsed.entries.filter(isCacheEntry) };
  } catch {
    return emptyCache();
  }
};
var writeCache = (cachePath, entry) => {
  fs9.mkdirSync(path9.dirname(cachePath), { recursive: true });
  const cache = readCache(cachePath);
  const existingIndex = cache.entries.findIndex((candidate) => candidate.key === entry.key);
  if (existingIndex === -1) cache.entries.push(entry);
  else if (cache.entries[existingIndex].observedAt <= entry.observedAt) {
    cache.entries[existingIndex] = entry;
  }
  const temporary = `${cachePath}.${process.pid}.${(0, import_crypto3.randomUUID)()}.tmp`;
  try {
    fs9.writeFileSync(temporary, `${JSON.stringify(cache, null, 2)}
`, { mode: 384 });
    fs9.renameSync(temporary, cachePath);
  } finally {
    try {
      fs9.unlinkSync(temporary);
    } catch {
    }
  }
};
var cacheKey = (harness, executableIdentity, invocation, purpose, modelRequests) => (0, import_crypto3.createHash)("sha256").update(
  JSON.stringify({
    harness,
    executableIdentity,
    cliArgsHash: invocation.cliArgsHash,
    normalizationVersion: HARNESS_CONFIGURATION_NORMALIZATION_VERSION,
    probeRegistryVersion: AVAILABILITY_REGISTRY_VERSION,
    purpose,
    ...purpose === "review" ? { reviewSessionPolicyVersion: REVIEW_SESSION_POLICY_VERSION } : {},
    ...modelRequests.length > 0 ? { modelRequests: modelRequestsHash(modelRequests) } : {}
  })
).digest("hex");
var readinessEvidence = () => ({
  file: "strikethroo-readiness.txt",
  content: `strikethroo-readiness:${(0, import_crypto3.randomUUID)()}
`
});
var readinessPrompt = (evidence) => `Run a shell command that creates ${evidence.file} in the current workspace with the exact UTF-8 content ${JSON.stringify(evidence.content)}. Do not use a file editing tool.
STRIKETHROO_READINESS=${JSON.stringify(evidence)}
`;
var initializeProbeWorkspace = () => {
  const workspace = fs9.mkdtempSync(path9.join(os.tmpdir(), "strikethroo-harness-probe-"));
  const initialized = (0, import_child_process4.spawnSync)("git", ["init", "--quiet"], {
    cwd: workspace,
    shell: false,
    stdio: "ignore",
    timeout: 5e3
  });
  if (initialized.status === 0 && !initialized.error) return workspace;
  fs9.rmSync(workspace, { recursive: true, force: true });
  return void 0;
};
var hasReadinessEvidence = (workspace, evidence) => {
  const target = path9.join(workspace, evidence.file);
  try {
    return fs9.lstatSync(target).isFile() && fs9.readFileSync(target, "utf8") === evidence.content;
  } catch {
    return false;
  }
};
var outcome = (harness, available, now, reason) => ({
  harness,
  available,
  observedAt: now,
  expiresAt: now + (available ? AVAILABLE_TTL_MS : UNAVAILABLE_TTL_MS),
  reason,
  source: "probe"
});
var checkHarnessAvailability = async (request, overrides = {}) => {
  const active = { ...defaultDependencies, ...overrides };
  const now = active.now();
  const purpose = request.purpose ?? "task";
  const bypass = (target) => ({
    harness: target,
    available: true,
    observedAt: now,
    expiresAt: now,
    reason: "Native/current harness targets do not require a probe.",
    source: "bypass"
  });
  const harness = request.harness;
  if (harness === void 0) {
    return purpose === "review" ? outcome(
      request.currentHarness,
      false,
      now,
      "Review readiness requires an explicit harness."
    ) : bypass(request.currentHarness);
  }
  if (purpose === "task" && harness === request.currentHarness) return bypass(harness);
  const { invocation } = request;
  if (purpose === "review") {
    const cleanSession = validateReviewCliArgs(harness, invocation.cliArgs);
    if (!cleanSession.ok) return outcome(harness, false, now, cleanSession.detail);
  }
  const adapter2 = EXTERNAL_HARNESS_ADAPTERS[harness];
  const executableIdentity = active.resolveExecutable(adapter2.executable);
  if (!executableIdentity)
    return outcome(
      harness,
      false,
      now,
      `Harness executable '${adapter2.executable}' was not found on PATH.`
    );
  const modelRequests = mergeModelRequests(
    purpose === "task" ? [...request.modelRequests ?? []] : [],
    cliArgsModelRequests(harness, invocation.cliArgs)
  );
  const key = cacheKey(harness, executableIdentity, invocation, purpose, modelRequests);
  const cachePath = path9.join(request.strikethrooRoot, AVAILABILITY_CACHE_RELATIVE_PATH);
  const cached = readCache(cachePath).entries.find(
    (entry) => entry.key === key && entry.expiresAt > now
  );
  if (cached) {
    const { key: _key, ...cachedOutcome } = cached;
    return { ...cachedOutcome, source: "cache" };
  }
  const complete = (result) => {
    const { source: _source, ...cacheEntry } = result;
    try {
      writeCache(cachePath, { key, ...cacheEntry });
    } catch {
    }
    return result;
  };
  const probeWorkspace = initializeProbeWorkspace();
  if (!probeWorkspace) {
    return complete(
      outcome(
        harness,
        false,
        now,
        "Could not initialize the disposable Git workspace for the readiness check."
      )
    );
  }
  try {
    const listedModels = modelRequests.length > 0 ? await active.listModels(harness, executableIdentity, request.workspace) : null;
    const directMap = listedModels && listedModels.length > 0 ? resolveModelsFromList(listedModels, modelRequests) : void 0;
    const resolvedArgs = directMap ? resolveCliArgs(harness, invocation.cliArgs, directMap) : void 0;
    const probeCliArgs = resolvedArgs?.kind === "resolved" ? resolvedArgs.cliArgs : invocation.cliArgs;
    const needsProbeMapping = modelRequests.length > 0 && directMap === void 0;
    const evidence = readinessEvidence();
    const prompt = readinessPrompt(evidence) + (needsProbeMapping ? modelMappingPrompt(harness, modelRequests) : "");
    const timeoutMs = needsProbeMapping ? MODEL_MAPPING_PROBE_TIMEOUT_MS : PROBE_TIMEOUT_MS;
    const runWith = (cliArgs) => {
      const command = purpose === "review" ? buildReviewCommand({ harness, cliArgs, workspace: probeWorkspace, prompt }) : adapter2.buildCommand({ cliArgs, workspace: probeWorkspace, prompt });
      return active.runProbe({ ...command, executable: executableIdentity }, timeoutMs);
    };
    let probe = await runWith(probeCliArgs);
    const withoutModels = withoutModelOptions(harness, probeCliArgs);
    const reviewArgsVerified = purpose === "review" && resolvedArgs?.kind === "resolved";
    if (probe.exitCode !== 0 && !probe.timedOut && !probe.error && !reviewArgsVerified && withoutModels.length !== probeCliArgs.length) {
      fs9.rmSync(path9.join(probeWorkspace, MODEL_MAP_FILE), { force: true });
      probe = await runWith(withoutModels);
    }
    const available = probe.exitCode === 0 && !probe.timedOut && hasReadinessEvidence(probeWorkspace, evidence);
    const result = outcome(
      harness,
      available,
      now,
      available ? "Harness readiness verified." : probeFailureReason(probe, timeoutMs)
    );
    if (!available || modelRequests.length === 0) return complete(result);
    const models = directMap ?? readModelMapping(probeWorkspace, modelRequests);
    return complete({
      ...result,
      models,
      ...models.source === "list" ? {} : { expiresAt: now + UNAVAILABLE_TTL_MS }
    });
  } finally {
    fs9.rmSync(probeWorkspace, { recursive: true, force: true });
  }
};

// src/skill-scripts/shared/harness-discovery.ts
var unavailable = (harness, now, reason) => ({
  harness,
  available: false,
  observedAt: now,
  expiresAt: now,
  reason,
  source: "probe"
});
var discoverHarnesses = async (request, overrides = {}) => {
  const configuration = loadHarnessConfiguration(request.strikethrooRoot);
  if (configuration.kind === "invalid") {
    const now = (overrides.now ?? Date.now)();
    return {
      outcomes: SUPPORTED_HARNESSES.map(
        (harness) => unavailable(harness, now, "Harness configuration is invalid.")
      ),
      reviewerCandidates: [],
      configurationErrors: configuration.errors
    };
  }
  const resolvedCliArgs = /* @__PURE__ */ new Map();
  const outcomes = await Promise.all(
    SUPPORTED_HARNESSES.map(async (harness) => {
      try {
        const outcome2 = await checkHarnessAvailability(
          {
            strikethrooRoot: request.strikethrooRoot,
            workspace: request.workspace,
            harness,
            currentHarness: request.currentHarness,
            invocation: configuration.config[harness],
            purpose: "review"
          },
          overrides
        );
        if (!outcome2.available) return outcome2;
        const cliArgs = resolveCliArgs(
          harness,
          configuration.config[harness].cliArgs,
          outcome2.models
        );
        if (cliArgs.kind === "unresolved") {
          return { ...outcome2, available: false, reason: cliArgs.detail };
        }
        resolvedCliArgs.set(harness, cliArgs.cliArgs);
        return outcome2;
      } catch (error) {
        const reason = error instanceof Error ? error.message : "Harness availability check failed.";
        return unavailable(harness, Date.now(), reason);
      }
    })
  );
  const isReady = (harness) => outcomes.find((candidate) => candidate.harness === harness)?.available === true;
  const alternatives = SUPPORTED_HARNESSES.filter(
    (harness) => harness !== request.currentHarness && isReady(harness)
  );
  const reviewerCandidates = isReady(request.currentHarness) ? [...alternatives, request.currentHarness] : alternatives;
  const reviewerInvocations = Object.fromEntries(
    reviewerCandidates.map((harness) => [
      harness,
      { cliArgs: resolvedCliArgs.get(harness) ?? configuration.config[harness].cliArgs }
    ])
  );
  return { outcomes, reviewerCandidates, reviewerInvocations };
};

// src/skill-scripts/shared/review-findings.ts
var import_child_process5 = require("child_process");
var SEVERITIES = ["critical", "major", "minor", "info"];
var XMLLINT_TIMEOUT_MS = 3e4;
var OUTPUT_CAP = 2e3;
var runXmllint = (args, timeoutMs, stdoutLimit = OUTPUT_CAP) => new Promise((resolve5) => {
  let settled = false;
  let stdout = "";
  let stderr = "";
  const finish = (run2) => {
    if (settled) return;
    settled = true;
    resolve5(run2);
  };
  const capped = (current, chunk) => current.length < OUTPUT_CAP ? current + String(chunk).slice(0, OUTPUT_CAP - current.length) : current;
  const child = (0, import_child_process5.spawn)("xmllint", ["--nonet", ...args], {
    shell: false,
    stdio: ["ignore", "pipe", "pipe"]
  });
  const timer = setTimeout(() => {
    child.kill("SIGKILL");
    finish({ kind: "timed-out" });
  }, timeoutMs);
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", (chunk) => {
    if (stdout.length + chunk.length > stdoutLimit) {
      child.kill("SIGKILL");
      clearTimeout(timer);
      finish({ kind: "output-limit" });
    } else {
      stdout += chunk;
    }
  });
  child.stderr?.on("data", (chunk) => {
    stderr = capped(stderr, chunk);
  });
  child.once("error", (error) => {
    clearTimeout(timer);
    finish({
      kind: "launch-failed",
      code: error.code,
      message: error.message
    });
  });
  child.once("close", (code) => {
    clearTimeout(timer);
    finish({ kind: "exited", code, stdout, stderr });
  });
});
var validateAgainstSchema = async (xsdFile, xmlFile, timeoutMs = XMLLINT_TIMEOUT_MS) => {
  const run2 = await runXmllint(["--schema", xsdFile, xmlFile, "--noout"], timeoutMs);
  switch (run2.kind) {
    case "output-limit":
      return {
        kind: "validator-unavailable",
        detail: `xmllint exceeded its output limit for ${xmlFile}.`
      };
    case "timed-out":
      return {
        kind: "validator-unavailable",
        detail: `xmllint did not return a verdict on ${xmlFile} within ${timeoutMs} ms, so the findings could not be validated.`
      };
    case "launch-failed":
      return {
        kind: "validator-unavailable",
        detail: run2.code === "ENOENT" ? "`xmllint` was not found on PATH. The review gate validates every emitted review.xml against the vendored schema and cannot certify findings without it. Install libxml2-utils (or your platform equivalent) and re-run." : `\`xmllint\` could not be run (${run2.code ?? "unknown error"}): ${run2.message}`
      };
    case "exited":
      return run2.code === 0 ? { kind: "valid" } : {
        kind: "invalid",
        detail: run2.stderr.trim() || `xmllint exited ${run2.code ?? "with no status"}.`
      };
  }
};
var COUNT_FIELDS = ["total", ...SEVERITIES, "unlabelled"];
var COMMENTS_XPATH = "/*[local-name()='review' and namespace-uri()='urn:self-review:v2']/*[local-name()='file' and namespace-uri()='urn:self-review:v2']/*[local-name()='comment' and namespace-uri()='urn:self-review:v2']";
var LABELLED = SEVERITIES.map((label) => `@severity='${label}'`).join(" or ");
var COUNTS_XPATH = `concat(${[
  `count(${COMMENTS_XPATH})`,
  ...SEVERITIES.map((label) => `count(${COMMENTS_XPATH}[@severity='${label}'])`),
  `count(${COMMENTS_XPATH}[not(${LABELLED})])`,
  "count(/*/*/*)"
].join(", ',', ")})`;
var countFindingsWithXmllint = async (xmlFile, timeoutMs = XMLLINT_TIMEOUT_MS) => {
  const run2 = await runXmllint(["--xpath", COUNTS_XPATH, xmlFile], timeoutMs);
  if (run2.kind !== "exited" || run2.code !== 0) return null;
  const values = run2.stdout.trim().split(",");
  if (values.length !== COUNT_FIELDS.length + 1 || values.some((value) => !/^\d+(?:\.0+)?$/.test(value))) {
    return null;
  }
  const counts = Object.fromEntries(
    COUNT_FIELDS.map((field, index) => [field, Number(values[index])])
  );
  if (Object.values(counts).some((value) => !Number.isSafeInteger(value)) || counts.total !== Number(values[COUNT_FIELDS.length]) || counts.total !== SEVERITIES.reduce((sum, label) => sum + counts[label], counts.unlabelled)) {
    return null;
  }
  return counts;
};
var PROJECTION_BATCH_SIZE = 8;
var PROJECTION_BATCH_OUTPUT_LIMIT = 8 * 1024 * 1024;
var PROJECTION_TOTAL_OUTPUT_LIMIT = 64 * 1024 * 1024;
var SUMMARY_LIMIT = 400;
var frameXPath = (expression) => `string-length(string(${expression})), ':', string(${expression})`;
var projectionXPath = (start, end) => {
  const fields = [];
  for (let index = start; index < end; index++) {
    const comment = `(/*/*/*)[${index + 1}]`;
    fields.push(
      ...[
        `count(${comment})`,
        `${comment}/../@path`,
        ...[
          "new-line-start",
          "new-line-end",
          "old-line-start",
          "old-line-end",
          "severity",
          "confidence"
        ].map((attribute) => `${comment}/@${attribute}`),
        ...["category", "body"].map(
          (name) => `${comment}/*[local-name()='${name}' and namespace-uri()='urn:self-review:v2']`
        )
      ].map(frameXPath)
    );
  }
  return `concat(${fields.join(", ")})`;
};
var unframe = (output) => {
  const fields = [];
  let offset = 0;
  while (offset < output.length) {
    const colon = output.indexOf(":", offset);
    const length = output.slice(offset, colon);
    if (colon === -1 || !/^\d+$/.test(length)) return null;
    const count = Number(length);
    if (!Number.isSafeInteger(count) || count > output.length) return null;
    let end = colon + 1;
    for (let character = 0; character < count; character++) {
      if (end >= output.length) return null;
      end += output.codePointAt(end) > 65535 ? 2 : 1;
    }
    fields.push(output.slice(colon + 1, end));
    offset = end;
  }
  return fields;
};
var readFindingsWithXmllint = async (xmlFile, count, timeoutMs = XMLLINT_TIMEOUT_MS) => {
  if (!Number.isSafeInteger(count) || count < 0) return null;
  const findings = [];
  const deadline = Date.now() + timeoutMs;
  let totalOutput = 0;
  for (let start = 0; start < count; start += PROJECTION_BATCH_SIZE) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    const end = Math.min(start + PROJECTION_BATCH_SIZE, count);
    const run2 = await runXmllint(
      ["--xpath", projectionXPath(start, end), xmlFile],
      remaining,
      PROJECTION_BATCH_OUTPUT_LIMIT
    );
    if (run2.kind !== "exited" || run2.code !== 0) return null;
    totalOutput += run2.stdout.length;
    if (totalOutput > PROJECTION_TOTAL_OUTPUT_LIMIT) return null;
    const fields = unframe(run2.stdout.endsWith("\n") ? run2.stdout.slice(0, -1) : run2.stdout);
    if (fields === null || fields.length !== (end - start) * 10) return null;
    for (let offset = 0; offset < fields.length; offset += 10) {
      const [
        exists,
        file,
        newStart,
        newEnd,
        oldStart,
        oldEnd,
        severity,
        confidence,
        category,
        body
      ] = fields.slice(offset, offset + 10);
      if (exists !== "1") return null;
      findings.push({
        file,
        location: newStart ? `new:${newStart}-${newEnd || newStart}` : oldStart ? `old:${oldStart}-${oldEnd || oldStart}` : null,
        severity: SEVERITIES.includes(severity) ? severity : null,
        confidence: ["high", "medium", "low"].includes(confidence) ? confidence : null,
        category: category.trim() || null,
        summary: body.trim().slice(0, SUMMARY_LIMIT)
      });
    }
  }
  return findings;
};
var SKIPPED_SECTIONS = [
  ["<!--", "-->"],
  ["<![CDATA[", "]]>"],
  ["<?", "?>"]
];
var stripCommentsCdataAndPis = (xml) => {
  const kept = [];
  let index = 0;
  let start = 0;
  while ((index = xml.indexOf("<", index)) !== -1) {
    const section = SKIPPED_SECTIONS.find(([opener2]) => xml.startsWith(opener2, index));
    if (section === void 0) {
      index += 1;
      continue;
    }
    kept.push(xml.slice(start, index));
    const [opener, closer] = section;
    const end = xml.indexOf(closer, index + opener.length);
    index = end === -1 ? xml.length : end + closer.length;
    start = index;
  }
  kept.push(xml.slice(start));
  return kept.join("");
};
var FORBIDDEN_DECLARATION_RE = /<!(DOCTYPE|ENTITY|ELEMENT|ATTLIST|NOTATION)\b/i;
var hasForbiddenDeclarations = (xml) => FORBIDDEN_DECLARATION_RE.test(stripCommentsCdataAndPis(xml));

// src/skill-scripts/code-review.ts
var HOOK_RELATIVE_PATH = path10.join("config", "hooks", "CODE_REVIEW.md");
var XSD_RELATIVE_PATH = path10.join("config", "schemas", "self-review-v2.xsd");
var REVIEW_DIR_NAME = "review";
var BASE_COMMIT_FILE_NAME = "base-commit.json";
var REVIEW_FILE_NAME = "review.xml";
var FINDINGS_FILE_NAME = "findings.json";
var TRANSCRIPT_FILE_NAME = "reviewer-output.txt";
var writeReviewFile = (file, contents) => {
  fs10.mkdirSync(path10.dirname(file), { recursive: true });
  fs10.writeFileSync(file, contents, "utf8");
};
var writeTranscript = (reviewDir, transcript) => {
  if (transcript === void 0 || transcript === "") return;
  try {
    writeReviewFile(path10.join(reviewDir, TRANSCRIPT_FILE_NAME), transcript);
  } catch {
  }
};
var createFindingsGate = () => async (context) => {
  const findingsFile = path10.join(path10.dirname(context.reviewFile), FINDINGS_FILE_NAME);
  const write = (file, contents, what) => {
    try {
      writeReviewFile(file, contents);
    } catch (error) {
      throw new Error(`${what} could not be written to ${file}: ${errorMessage(error)}`);
    }
  };
  const record = (payload) => write(findingsFile, `${JSON.stringify(payload, null, 2)}
`, "The review findings");
  const base = { reviewFile: context.reviewFile, xsdFile: context.xsdFile };
  const fail2 = (kind, detail) => {
    record({ ...base, status: kind, detail, findings: [] });
    return { kind, detail };
  };
  const delivered = extractReviewDocument(context.reviewerStdout, context.deliveryToken);
  if (delivered === null) {
    const detail = "The reviewer printed no complete findings document between this dispatch's delimiters. A review with no findings document cannot be read as a review with no findings.";
    return fail2("findings-absent", detail);
  }
  write(
    context.reviewFile,
    delivered.endsWith("\n") ? delivered : `${delivered}
`,
    "The delivered findings document"
  );
  if (hasForbiddenDeclarations(delivered)) {
    const detail = `${context.reviewFile} carries a DOCTYPE or entity declaration (<!DOCTYPE, <!ENTITY, <!ELEMENT, <!ATTLIST or <!NOTATION). The review gate accepts only the schema's own syntax, so the document was refused before validation and none of its findings was recorded.`;
    return fail2("schema-invalid", detail);
  }
  const validation = await validateAgainstSchema(context.xsdFile, context.reviewFile);
  if (validation.kind === "validator-unavailable") {
    return fail2("validator-unavailable", validation.detail);
  }
  if (validation.kind === "invalid") {
    const detail = `${context.reviewFile} does not validate against ${context.xsdFile}, so its findings could not be certified and none of them was recorded. xmllint reported: ${validation.detail}`;
    return fail2("schema-invalid", detail);
  }
  const counts = await countFindingsWithXmllint(context.reviewFile);
  if (counts === null) {
    return fail2(
      "validator-unavailable",
      `${context.reviewFile} validated, but xmllint could not read its finding counts, so the review could not be certified.`
    );
  }
  const findings = await readFindingsWithXmllint(context.reviewFile, counts.total);
  if (findings === null) {
    return fail2(
      "validator-unavailable",
      `${context.reviewFile} validated, but xmllint could not project its findings, so the review could not be certified.`
    );
  }
  record({ ...base, status: "evaluated", counts, findings });
  return { kind: "evaluated", counts, findingsFile };
};
var CONTINUE = { action: "continue", exitCode: 0 };
var HALT_REVIEW = { action: "halt", exitCode: 1 };
var HALT_INFRASTRUCTURE = { action: "halt", exitCode: 2 };
var _classify = (outcome2) => {
  switch (outcome2.kind) {
    case "infrastructure-failure":
      return HALT_INFRASTRUCTURE;
    case "launched-failure":
      return HALT_REVIEW;
    case "reviewed":
      return outcome2.verdict.kind === "review-recorded" ? CONTINUE : HALT_REVIEW;
    case "skipped":
    case "fallback":
      return CONTINUE;
  }
};
var reviewSummary = (outcome2) => {
  if (outcome2.kind === "skipped" && outcome2.reason === "review-disabled") {
    return `Skipped; ${outcome2.detail}`;
  }
  const reviewer = "harness" in outcome2 ? `Harness: ${outcome2.harness}; model: CLI-selected (exact model unknown).` : "No reviewer performed a certified review.";
  if (outcome2.kind === "reviewed" && outcome2.verdict.kind === "review-recorded" && "counts" in outcome2) {
    return `${outcome2.counts.total === 0 ? "Pass" : "Address"}; ${reviewer} Findings: ${outcome2.counts.total}.`;
  }
  return `Failed; ${reviewer} ${outcome2.detail}`.replace(/\s+/g, " ").trim();
};
var decide = (outcome2) => ({
  ...outcome2,
  action: _classify(outcome2).action,
  codeReview: reviewSummary(outcome2)
});
var defaultDependencies2 = {
  discover: discoverHarnesses,
  dispatch: dispatchReview,
  readDiff: readCumulativeDiff,
  validatorAvailable: () => executableResolves("xmllint")
};
var readReviewerSkill = () => {
  const skillFile = path10.resolve(__dirname, "..", "SKILL.md");
  const content = readTextOrNull(skillFile);
  return content === null ? "Load the `st-code-review` skill and follow its Operating Procedure. If that skill is not installed on this harness, follow the mandate below exactly." : content;
};
var skip = (reason, detail) => decide({ kind: "skipped", reason, detail });
var infrastructureFailure = (detail) => decide({ kind: "infrastructure-failure", detail });
var runReview = async (request, overrides = {}) => {
  const dependencies2 = { ...defaultDependencies2, ...overrides };
  const startPath = request.startPath ?? process.cwd();
  const strikethrooRoot = discoverPlanWorkspace(request.plan, startPath);
  if (!strikethrooRoot) {
    return infrastructureFailure(
      `No Strikethroo workspace was found for plan "${request.plan}" from ${startPath}.`
    );
  }
  const configuration = loadCodeReviewConfiguration(strikethrooRoot);
  if (configuration.kind === "invalid") {
    return infrastructureFailure(configuration.detail);
  }
  if (!configuration.enabled) {
    return skip(
      "review-disabled",
      "Code review is disabled. Set code_review.enabled to true in config/config.yaml or select Enable code review in Customize to opt in."
    );
  }
  checkWorkspaceSchema(strikethrooRoot);
  const hookFile = path10.join(strikethrooRoot, HOOK_RELATIVE_PATH);
  const hookContent = readTextOrNull(hookFile);
  if (hookContent === null) {
    return skip(
      "hook-absent",
      `No code review mandate at ${hookFile}, so the review gate was skipped. Re-run \`npx strikethroo init\` to add it.`
    );
  }
  if (hookContent.trim().length === 0) {
    return skip(
      "hook-empty",
      `The code review mandate at ${hookFile} is empty, so the opted-in review gate was skipped.`
    );
  }
  const xsdFile = path10.join(strikethrooRoot, XSD_RELATIVE_PATH);
  if (!fs10.existsSync(xsdFile)) {
    return skip(
      "xsd-absent",
      `No findings schema at ${xsdFile}, so findings could not be validated and the review gate was skipped. Re-run \`npx strikethroo init\` to add it.`
    );
  }
  if (!dependencies2.validatorAvailable()) {
    return skip(
      "validator-absent",
      "No `xmllint` on PATH, so emitted findings could not be validated against the vendored schema and the review gate was skipped. Install libxml2-utils (Debian/Ubuntu), libxml2 (Homebrew), or your platform equivalent to enable the gate."
    );
  }
  const workspace = path10.dirname(path10.dirname(strikethrooRoot));
  const resolved = resolvePlan(request.plan, startPath);
  if (!resolved) {
    return infrastructureFailure(`Plan "${request.plan}" was not found or is invalid.`);
  }
  if (resolved.strikethrooRoot !== strikethrooRoot) {
    return infrastructureFailure(
      `Plan "${request.plan}" resolved outside the workspace whose review preference was checked.`
    );
  }
  const { planDir, planFile, planId } = resolved;
  const baseCommitFile = path10.join(planDir, REVIEW_DIR_NAME, BASE_COMMIT_FILE_NAME);
  const baseCommit = readBaseCommit(baseCommitFile);
  if (baseCommit === null) {
    return skip(
      "base-commit-absent",
      `No base commit was recorded at ${baseCommitFile}, so the review had no anchored diff scope and the review gate was skipped.`
    );
  }
  const discovery = await dependencies2.discover({
    strikethrooRoot,
    workspace,
    currentHarness: request.currentHarness
  });
  if (discovery.configurationErrors !== void 0) {
    return infrastructureFailure(
      `Harness invocation configuration is invalid: ${discovery.configurationErrors.join(" ")}`
    );
  }
  const harness = discovery.reviewerCandidates[0];
  if (harness === void 0) {
    return skip(
      "no-reviewer-candidate",
      "No harness passed the clean-session readiness check; review gate skipped. " + SUPPORTED_HARNESSES.map((candidate) => {
        const outcome2 = discovery.outcomes.find((item) => item.harness === candidate);
        const label = candidate === request.currentHarness ? `${candidate} (current harness)` : candidate;
        return `${label}: ${outcome2?.reason ?? "No availability outcome was reported."}` + (outcome2?.source === "cache" ? " (cached readiness result)" : "");
      }).join(" ")
    );
  }
  const diff = dependencies2.readDiff(workspace, baseCommit);
  if (diff === null) {
    return infrastructureFailure(
      `git diff ${baseCommit} failed in ${workspace}. The base commit was recorded, so this is a real failure rather than an absent-scope skip.`
    );
  }
  if (diff.trim() === "") {
    return skip(
      "empty-diff",
      `The diff from ${baseCommit} to the working tree in ${workspace} is empty, so there was nothing to review. No reviewer was dispatched, and nothing was certified.`
    );
  }
  const reviewDir = path10.join(planDir, REVIEW_DIR_NAME);
  const reviewFile = path10.join(reviewDir, REVIEW_FILE_NAME);
  try {
    fs10.mkdirSync(reviewDir, { recursive: true });
  } catch (error) {
    return infrastructureFailure(
      `Could not create the review directory ${reviewDir}: ${errorMessage(error)}`
    );
  }
  const staleArtifacts = [reviewFile, path10.join(reviewDir, TRANSCRIPT_FILE_NAME)];
  for (const stale of staleArtifacts) {
    try {
      fs10.rmSync(stale, { force: true });
    } catch (error) {
      return infrastructureFailure(
        `Could not remove the stale review artifact ${stale}: ${errorMessage(error)}`
      );
    }
  }
  const deliveryToken = makeDeliveryToken();
  const prompt = buildReviewerPrompt({
    planId,
    planFile,
    strikethrooRoot,
    workspace,
    hookFile,
    hookContent,
    xsdFile,
    baseCommit,
    diff,
    skillInstructions: readReviewerSkill(),
    deliveryToken
  });
  const invocation = discovery.reviewerInvocations?.[harness];
  const dispatched = await dependencies2.dispatch({
    harness,
    workspace,
    prompt,
    ...invocation === void 0 ? {} : { cliArgs: invocation.cliArgs }
  });
  if (dispatched.kind === "infrastructure-failure") {
    return infrastructureFailure(dispatched.detail);
  }
  if (dispatched.kind === "fallback") {
    return decide({
      kind: "fallback",
      harness,
      reason: dispatched.reason,
      detail: dispatched.detail
    });
  }
  if (dispatched.kind === "launched-failure") {
    writeTranscript(reviewDir, dispatched.stdout);
    return decide({
      kind: "launched-failure",
      harness,
      reviewFile,
      exitCode: dispatched.exitCode,
      detail: `The ${harness} reviewer exited ${dispatched.exitCode}.`
    });
  }
  const evaluate = dependencies2.evaluateFindings ?? createFindingsGate();
  const findingsGate = await evaluate({
    reviewFile,
    xsdFile,
    planDir,
    reviewerStdout: dispatched.stdout ?? "",
    deliveryToken
  });
  if (findingsGate.kind !== "evaluated") {
    writeTranscript(reviewDir, dispatched.stdout);
  }
  return decide({
    kind: "reviewed",
    harness,
    baseCommit,
    reviewFile,
    ...reviewedFieldsFor(findingsGate)
  });
};
var reviewedFieldsFor = (outcome2) => {
  if (outcome2.kind !== "evaluated") {
    return { verdict: { kind: "review-failed" }, detail: outcome2.detail };
  }
  const { counts, findingsFile } = outcome2;
  const byLabel = SEVERITIES.filter((label) => counts[label] > 0).map((label) => `${counts[label]} ${label}`).concat(counts.unlabelled > 0 ? [`${counts.unlabelled} unlabelled`] : []).join(", ");
  return {
    verdict: { kind: "review-recorded" },
    counts,
    detail: counts.total === 0 ? `The reviewer raised no findings. See ${findingsFile}.` : `The reviewer raised ${counts.total} finding(s) (${byLabel}). They are recorded, not applied: read them and decide which to act on. See ${findingsFile}.`
  };
};
var _resultLine = (result) => `${JSON.stringify(result)}
`;
function emit(result) {
  emitJsonLine(result, _classify(result).exitCode);
}
var main = async () => {
  const [planArg, harnessArg] = process.argv.slice(2);
  if (!planArg || !harnessArg || !SUPPORTED_HARNESSES.includes(harnessArg)) {
    emit(
      infrastructureFailure(
        `Usage: code-review.cjs <plan-id-or-path> <current-harness>. <current-harness> is one of: ${SUPPORTED_HARNESSES.join(", ")}.`
      )
    );
  }
  emit(await runReview({ plan: planArg, currentHarness: harnessArg }));
};
if (require.main === module) {
  main().catch((error) => {
    emit(infrastructureFailure(`Code review gate infrastructure failed: ${errorMessage(error)}`));
  });
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  _classify,
  _readCumulativeDiff,
  _resultLine,
  createFindingsGate,
  runReview
});
/*! Bundled license information:

js-yaml/dist/js-yaml.mjs:
  (*! js-yaml 5.4.2 https://github.com/nodeca/js-yaml @license MIT *)
*/
