// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const SHELL_TIMEOUT_MS = 15_000;
const MAX_OUTPUT_BYTES = 4_000_000;
const MARK = "__airdust_environment__";
const PRINT_ENVIRONMENT = `echo ${MARK}; /usr/bin/env -0; echo ${MARK}`;
const KEPT_NAMES = ["HOME", "USER", "LOGNAME", "TMPDIR", "LANG"];
/** What finds a program, its sign-in and the network. A key or another server is left out. */
const TERMINAL_NAMES = new Set([
  "PATH",
  "__MISE_DIFF",
  "CLAUDE_CONFIG_DIR",
  "CODEX_HOME",
  ...["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "NO_PROXY"].flatMap((name) => [
    name,
    name.toLowerCase(),
  ]),
  "NODE_EXTRA_CA_CERTS",
]);

type Environment = Readonly<Record<string, string>>;

/** What a new terminal starts from. The keys of Airdust itself are not in it. */
function readStartEnvironment(shell: string): Environment {
  const kept = KEPT_NAMES.flatMap((name) => {
    const value = process.env[name];
    return value === undefined ? [] : [[name, value]];
  });
  return {
    ...Object.fromEntries(kept),
    SHELL: shell,
    TERM: "dumb",
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
  };
}

function parseEnvironment(output: string): Environment | undefined {
  const printed = output.split(`${MARK}\n`)[1];
  if (printed === undefined) return undefined;
  const pairs = printed.split("\0").flatMap((line) => {
    const nameEnd = line.indexOf("=");
    const name = line.slice(0, nameEnd);
    return TERMINAL_NAMES.has(name) ? [[name, line.slice(nameEnd + 1)]] : [];
  });
  return Object.fromEntries(pairs);
}

/** Where these programs usually are, for when the shell does not tell. */
function withUsualFolders(environment: Environment): Environment {
  const home = NodeOS.homedir();
  const folders = [
    NodePath.join(home, ".local/bin"),
    NodePath.join(home, ".bun/bin"),
    NodePath.join(home, ".volta/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
  return { ...environment, PATH: [environment["PATH"], ...folders].join(":") };
}

/**
 * Reads what programs need from the environment of a new terminal, as an app does not get the
 * `PATH` that programs were installed on. It asks the shell of the person, the way T3 Code does.
 */
export function readTerminalEnvironment(): Promise<Environment> {
  const shell = process.env["SHELL"] ?? NodeOS.userInfo().shell ?? "/bin/zsh";
  const start = readStartEnvironment(shell);
  return new Promise((resolve) => {
    const child = NodeChildProcess.execFile(
      shell,
      ["-ilc", PRINT_ENVIRONMENT],
      {
        encoding: "utf8",
        env: start,
        timeout: SHELL_TIMEOUT_MS,
        killSignal: "SIGKILL",
        maxBuffer: MAX_OUTPUT_BYTES,
      },
      (_error, output) => {
        const found = parseEnvironment(output);
        resolve(found === undefined ? withUsualFolders(start) : { ...start, ...found });
      },
    );
    child.stdin?.end();
  });
}
