/* global process, setTimeout, console, Buffer */
// hub-updater: changes one image's tag in the compose files that run it, and nothing else.
//
//   POST /update  { repo, from, to, dry }   Authorization: Bearer $UPDATER_TOKEN
//
// dry: reviews the change and says what would block it. Otherwise: pulls repo:to, writes the compose file,
// recreates only the services that use the image, and waits for them to run (and be healthy, if they have a
// healthcheck). Not running after that: the file goes back and the services are recreated on the old tag.
// Success: the old image is removed. Only compose files under UPDATER_ROOTS (colon-separated) can change.
import { execFile } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TOKEN = process.env.UPDATER_TOKEN ?? "";
const ROOTS = (process.env.UPDATER_ROOTS ?? "").split(":").filter(Boolean).map((r) => r.replace(/\/?$/, "/"));
const NODE = process.env.UPDATER_NODE ?? "this node";
const REPO = /^[a-z0-9][a-z0-9._/-]{0,199}$/;
const TAG = /^[\w][\w.-]{0,127}$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Unset: it stays up (so a deploy without the token still succeeds) and refuses every change.
const READY = TOKEN.length >= 24 && ROOTS.length > 0;
if (!READY) console.error("UPDATER_TOKEN (24+ characters) or UPDATER_ROOTS isn't set: refusing every request.");

function run(cmd, args, timeout = 120_000) {
  return new Promise((resolve, reject) =>
    execFile(cmd, args, { timeout, maxBuffer: 32 << 20 }, (err, stdout, stderr) =>
      err ? reject(new Error((stderr || err.message).trim().split("\n").slice(-3).join(" "))) : resolve(stdout),
    ),
  );
}
const docker = (args, timeout) => run("docker", args, timeout);
const compose = (t, file, args, timeout) => docker(["compose", "-p", t.project, "--project-directory", t.dir, "-f", file, ...args], timeout);

async function inspectAll() {
  const ids = (await docker(["ps", "-aq"])).split("\n").filter(Boolean);
  return ids.length ? JSON.parse(await docker(["inspect", ...ids])) : [];
}

/** The line(s) in a compose file that pin `ref`, as `image: ref` with optional quotes and comment. */
const imageLine = (ref) => new RegExp(`^(\\s*image:\\s*["']?)${esc(ref)}(["']?\\s*(#.*)?)$`, "gm");

/** Every compose file that runs repo:from here, what would change in it, and what blocks the change. */
async function plan(repo, from, to) {
  const checks = [];
  const block = (text) => checks.push({ level: "block", text });
  const ok = (text) => checks.push({ level: "ok", text });
  const ref = `${repo}:${from}`;
  const users = (await inspectAll()).filter((c) => c.Config.Image.replace(/@sha256:.*/, "") === ref);
  if (!users.length) block(`No container on ${NODE} runs ${ref}.`);

  const targets = new Map();
  for (const c of users) {
    const l = c.Config.Labels ?? {};
    const file = l["com.docker.compose.project.config_files"];
    const name = c.Name.replace(/^\//, "");
    if (!file) block(`${name} wasn't started by docker compose, so there is no file to change.`);
    else if (file.includes(",")) block(`${name} comes from several compose files (${file}); change it by hand.`);
    else if (!ROOTS.some((r) => file.startsWith(r))) block(`${file} is outside the folders the updater may change.`);
    else {
      const t = targets.get(file) ?? { file, project: l["com.docker.compose.project"], dir: l["com.docker.compose.project.working_dir"], services: new Set(), containers: [] };
      t.services.add(l["com.docker.compose.service"]);
      t.containers.push(name);
      targets.set(file, t);
    }
  }

  for (const t of targets.values()) {
    try {
      t.before = await readFile(t.file, "utf8");
    } catch (e) {
      block(`Can't read ${t.file}: ${e.message}`);
      continue;
    }
    const n = t.before.match(imageLine(ref))?.length ?? 0;
    if (!n) {
      block(`${t.file} doesn't spell out "image: ${ref}" (a variable?), so the updater can't change it safely.`);
      continue;
    }
    t.after = t.before.replace(imageLine(ref), `$1${repo}:${to}$2`);
    // Compose itself checks the changed file, read from a copy so nothing is written yet.
    const copy = join(tmpdir(), `plan-${process.pid}-${Date.now()}.yml`);
    try {
      await writeFile(copy, t.after);
      const cfg = JSON.parse(await compose(t, copy, ["config", "--format", "json"]));
      const changed = Object.entries(cfg.services ?? {}).filter(([, s]) => s.image === `${repo}:${to}`).map(([k]) => k);
      const missing = [...t.services].filter((s) => !changed.includes(s));
      if (missing.length) block(`In ${t.file}, ${missing.join(", ")} would still not run ${repo}:${to}.`);
      t.services = new Set(changed);
      ok(`${t.file}: ${changed.join(", ")} (${n} line${n === 1 ? "" : "s"}); compose accepts the change.`);
    } catch (e) {
      block(`Compose rejects the changed ${t.file}: ${e.message}`);
    } finally {
      await run("rm", ["-f", copy]).catch(() => {});
    }
  }

  // The new version must exist for this machine's CPU.
  try {
    // buildx, not `docker manifest inspect`: that one hangs about a minute after it has the answer.
    const m = JSON.parse(await docker(["buildx", "imagetools", "inspect", "--raw", `${repo}:${to}`], 60_000));
    const arch = { x64: "amd64", arm64: "arm64" }[process.arch] ?? process.arch;
    if (m.manifests && !m.manifests.some((x) => x.platform?.os === "linux" && x.platform?.architecture === arch)) {
      block(`${repo}:${to} has no linux/${arch} build.`);
    } else ok(`${repo}:${to} is published for this machine.`);
  } catch (e) {
    block(`Can't read ${repo}:${to} from its registry: ${e.message}`);
  }
  return { checks, targets: [...targets.values()] };
}

/** Waits until every container of the services runs (healthy, when it has a healthcheck) and stays up 20 s. */
async function settled(t) {
  const deadline = Date.now() + 180_000;
  let since = 0;
  let restarts = null;
  while (Date.now() < deadline) {
    await sleep(3_000);
    const mine = (await inspectAll()).filter(
      (c) => c.Config.Labels?.["com.docker.compose.project"] === t.project && t.services.has(c.Config.Labels?.["com.docker.compose.service"]),
    );
    const total = mine.reduce((n, c) => n + c.RestartCount, 0);
    const up = mine.length && mine.every((c) => c.State.Running && (!c.State.Health || c.State.Health.Status === "healthy"));
    if (mine.some((c) => c.State.Health?.Status === "unhealthy")) return "unhealthy";
    if (!up || (restarts !== null && total !== restarts)) since = 0;
    else since ||= Date.now();
    restarts = total;
    if (since && Date.now() - since >= 20_000) return null;
  }
  return "not running and healthy after 3 minutes";
}

let busy = false;

async function update({ repo, from, to, dry }) {
  if (![repo].every((x) => typeof x === "string" && REPO.test(x)) || ![from, to].every((x) => typeof x === "string" && TAG.test(x)) || from === to) {
    return { status: 400, body: { ok: false, message: "Send repo, from and to (an image name and two different tags)." } };
  }
  const p = await plan(repo, from, to);
  const blocked = p.checks.some((c) => c.level === "block");
  if (dry || blocked) return { status: 200, body: { ok: !blocked, checks: p.checks, message: blocked ? "Blocked." : "Ready." } };

  const log = [];
  await docker(["pull", "-q", `${repo}:${to}`], 900_000);
  log.push(`Pulled ${repo}:${to}.`);
  for (const t of p.targets) {
    const svcs = [...t.services];
    await writeFile(t.file, t.after); // same inode: truncates and rewrites
    try {
      await compose(t, t.file, ["up", "-d", "--no-deps", ...svcs], 300_000);
      const why = await settled(t);
      if (why) throw new Error(why);
      log.push(`${svcs.join(", ")}: running ${to}.`);
    } catch (e) {
      await writeFile(t.file, t.before);
      await compose(t, t.file, ["up", "-d", "--no-deps", ...svcs], 300_000).catch((e2) => log.push(`Rollback start failed: ${e2.message}`));
      log.push(`${svcs.join(", ")} on ${to}: ${e.message}. Rolled back to ${from}.`);
      return { status: 200, body: { ok: false, checks: p.checks, message: log.join(" ") } };
    }
  }
  await docker(["image", "rm", `${repo}:${from}`]).then(
    () => log.push(`Removed ${repo}:${from}.`),
    () => {},
  );
  return { status: 200, body: { ok: true, checks: p.checks, message: log.join(" ") } };
}

http
  .createServer(async (req, res) => {
    const reply = (status, body) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (req.method === "GET" && req.url === "/health") return reply(200, { ok: true });
    if (req.method !== "POST" || req.url !== "/update") return reply(404, { ok: false, message: "Not found." });
    if (!READY) return reply(503, { ok: false, message: `The updater on ${NODE} has no token set.` });
    const got = Buffer.from(req.headers.authorization ?? "");
    const want = Buffer.from(`Bearer ${TOKEN}`);
    if (got.length !== want.length || !timingSafeEqual(got, want)) return reply(401, { ok: false, message: "Bad token." });
    let raw = "";
    for await (const chunk of req) if ((raw += chunk).length > 4096) return reply(413, { ok: false, message: "Too big." });
    let input;
    try {
      input = JSON.parse(raw);
    } catch {
      return reply(400, { ok: false, message: "Send JSON." });
    }
    if (!input.dry && busy) return reply(409, { ok: false, message: `${NODE} is already updating something.` });
    if (!input.dry) busy = true;
    try {
      const r = await update(input);
      console.log(`${input.dry ? "review" : "update"} ${input.repo}:${input.from} -> ${input.to}: ${r.body.message}`);
      reply(r.status, r.body);
    } catch (e) {
      console.error(e);
      reply(500, { ok: false, message: e.message });
    } finally {
      if (!input.dry) busy = false;
    }
  })
  .listen(8080, () => console.log(`hub-updater on ${NODE}, may change compose files under ${ROOTS.join(" ")}`));
