/**
 * What an agent is doing, in words, from the name of the tool it calls.
 *
 * Each agent product names its tools differently (`grep_search`, `StrReplace`, `bash`,
 * `view_file`). The words in the name are read instead of a list of exact names, so a change of
 * agent product does not bring raw tool names into the status.
 */

const FILE = '(?:to|the|in|files?|dirs?|director(?:y|ies)|folders?|paths?|code|codebase|repo|repository|contents?|lines?|notebook|text|skill|symbols?|many|multiple)';

/** A rule must match the whole name. `search issues` is not a code search, so it must not match. */
const ACTIVITY_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(?:(?:web|internet) ?search|search (?:the )?(?:web|internet))(?: tool)?$/, 'Searching the web'],
  [/^(?:web ?fetch|fetch|(?:fetch|read|open|browse) (?:url|web ?page|web))(?: tool)?$/, 'Reading a web page'],
  [/^(?:await|wait|sleep)(?: (?:for|shell|command|terminal|task|output))*$/, 'Waiting for a command'],
  [
    /^(?:(?:run|execute|exec|local|in|unified) )*(?:shell|bash|powershell|terminal|command|cmd|exec)(?: (?:command|cmd|exec|call|tool))*$/,
    'Running a command',
  ],
  [/^(?:(?:update|write|read|create|manage|exit) )*(?:todos?|plan)(?: ?(?:write|read|list|mode))*$/, 'Updating the plan'],
  [/^(?:(?:run|spawn|launch|start|dispatch) )*(?:task|sub ?agent|agent)(?: tool)?$/, 'Working on a subtask'],
  [/^(?:(?:read|get|run|check) )*(?:lints?|linter|diagnostics|typecheck)(?: errors)?$/, 'Checking the code'],
  [
    new RegExp(`^(?:(?:multi|str|string|search|inline|file|notebook|apply) )*(?:edit|multiedit|write|delete|replace|patch|diff)(?: (?:${FILE}|editor|based|edit|tool))*$`),
    'Editing files',
  ],
  [new RegExp(`^(?:create|insert|remove|rename|move)(?: ${FILE})+$`), 'Editing files'],
  [new RegExp(`^(?:glob|ls|tree|list)(?: (?:${FILE}|search|tool))*$`), 'Browsing folders'],
  [
    new RegExp(`^(?:(?:${FILE}|semantic|sem) )*(?:grep|rg|ripgrep|search|find)(?: (?:${FILE}|search|by|name|for|tool))*$`),
    'Searching the codebase',
  ],
  [new RegExp(`^(?:(?:file|notebook) )?(?:read|view|cat|open)(?: (?:${FILE}|tool))*$`), 'Reading files'],
  [new RegExp(`^get(?: ${FILE})+$`), 'Reading files'],
];

/** `StrReplace`, `str_replace` and `str-replace` all give `str replace`. */
export function toolNameWords(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .toLowerCase();
}

/** The kind of work a tool does, or null when its name does not tell. */
export function toolActivity(toolName: string): string | null {
  const words = toolNameWords(toolName);
  return ACTIVITY_RULES.find(([pattern]) => pattern.test(words))?.[1] ?? null;
}

const PATH_START = String.raw`(^|[\s"'\`=(])(?:[A-Za-z]:)?`;
/** Captures the separator only when more of the path follows. */
const PATH_END = String.raw`(?:([\\/]+)(?=[^\s"'\`)])|[\\/]*(?=$|[\s"'\`)]))`;
const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
/** Folders that hold a run's copy of the repository. They mean nothing to a person. */
const WORKSPACE_ROOTS = [
  new RegExp(`${PATH_START}(?:[\\\\/][\\w.@~-]+)*[\\\\/]${UUID}${PATH_END}`, 'gi'),
  new RegExp(`${PATH_START}[\\\\/]agent[\\\\/]repos[\\\\/][\\w.@~-]+${PATH_END}`, 'g'),
  new RegExp(`${PATH_START}(?:[\\\\/][\\w.@~-]+)*[\\\\/]apex-document-attempt-\\w+${PATH_END}`, 'g'),
];

/** Makes the paths in a tool target relative to the repository. Null when nothing is left to show. */
export function withoutWorkspaceRoot(target: string | null | undefined): string | null {
  if (!target) return null;
  const text = WORKSPACE_ROOTS.reduce((current, root) => current.replace(
    root,
    (_match, before: string, separator?: string) => (separator ? before : `${before}.`),
  ), target).trim();
  return text === '.' ? null : text || null;
}

const MAX_TARGET_CHARS = 80;

/** One live status line: the kind of work, and the file, command or search when it is known. */
export function activityStatusLine(label: string, target: string | null | undefined): string {
  const text = withoutWorkspaceRoot(target)?.replace(/\s+/g, ' ');
  const isPath = Boolean(text && /[\\/]/.test(text) && !text.includes(' '));
  // A file pattern such as `**/*.{ts,tsx}` does not help a person who reads the status.
  if (!text || (text.includes('*') && !text.includes(' '))) return label;
  if (text.length <= MAX_TARGET_CHARS) return `${label}: ${text}`;
  // The end of a path has the file name. The start of a command has its name.
  return isPath
    ? `${label}: …${text.slice(-(MAX_TARGET_CHARS - 1))}`
    : `${label}: ${text.slice(0, MAX_TARGET_CHARS - 1)}…`;
}
