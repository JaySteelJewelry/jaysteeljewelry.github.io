/**
 * Where Studio reads and writes the site: the local working tree (`ADMIN_LOCAL_ROOT`, set by
 * `node server/dev.mjs`) or the GitHub repo (`GITHUB_CONTENT_TOKEN`) through the Git Data API, so a
 * publish is one atomic commit on the content branch. GitHub Pages then serves the new files.
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync, readdirSync, rmdirSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";

const SAFE_PATH = /^[A-Za-z0-9_][A-Za-z0-9_./-]*$/;

function checkPath(rel) {
  if (typeof rel !== "string" || !SAFE_PATH.test(rel) || rel.split("/").includes("..")) throw new Error("unsafe_path");
  return rel;
}

/** @returns {{mode:"local"|"github", label:string, readFiles:(paths:string[])=>Promise<Record<string,string|null>>, writeFiles:(files:Record<string,string|Buffer>, message:string)=>Promise<object>}|null} */
export function createStore(env = {}) {
  if (env.ADMIN_LOCAL_ROOT) return localStore(env.ADMIN_LOCAL_ROOT);
  if (env.GITHUB_CONTENT_TOKEN) {
    return githubStore({
      token: env.GITHUB_CONTENT_TOKEN,
      repo: env.GITHUB_CONTENT_REPO || "JaySteelJewelry/jaysteeljewelry.github.io",
      branch: env.GITHUB_CONTENT_BRANCH || "main",
      fetchImpl: env.ADMIN_FETCH || fetch,
    });
  }
  return null;
}

function localStore(rootDir) {
  const root = resolve(rootDir);
  const abs = (rel) => {
    checkPath(rel);
    const p = resolve(root, rel);
    if (p !== root && !p.startsWith(root + sep)) throw new Error("unsafe_path");
    return p;
  };
  return {
    mode: "local",
    label: "local working tree",
    async readFiles(paths) {
      const out = {};
      for (const rel of paths) {
        try {
          out[rel] = readFileSync(abs(rel), "utf8");
        } catch (e) {
          if (e.code === "ENOENT") out[rel] = null;
          else throw e;
        }
      }
      return out;
    },
    async writeFiles(files) {
      const written = [], removed = [];
      for (const [rel, value] of Object.entries(files)) {
        const p = abs(rel);
        if (value === null) {
          // Unpublished page: delete the public file (a missing file is not an error).
          rmSync(p, { force: true });
          removed.push(rel);
          try {
            const dir = dirname(p);
            if (dir !== root && readdirSync(dir).length === 0) rmdirSync(dir);
          } catch { /* keep the folder if anything else is in it */ }
          continue;
        }
        mkdirSync(dirname(p), { recursive: true });
        writeFileSync(p, value);
        written.push(rel);
      }
      return { written, removed };
    },
  };
}

function githubStore({ token, repo, branch, fetchImpl }) {
  const api = `https://api.github.com/repos/${repo}`;
  const refPath = `/git/ref/heads/${branch.split("/").map(encodeURIComponent).join("/")}`;
  const refsPath = `/git/refs/heads/${branch.split("/").map(encodeURIComponent).join("/")}`;

  async function gh(method, path, body, accept = "application/vnd.github+json") {
    let res;
    try {
      res = await fetchImpl(api + path, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          accept,
          "x-github-api-version": "2022-11-28",
          "user-agent": "jaysteel-studio",
          ...(body ? { "content-type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) {
      const err = new Error("github_unreachable");
      err.code = "github_unreachable";
      throw err;
    }
    if (!res.ok) {
      let detail = "";
      try {
        detail = (await res.text()).slice(0, 240);
      } catch { /* ignore */ }
      const err = new Error(`github_${res.status}`);
      err.status = res.status;
      err.detail = detail;
      throw err;
    }
    if (res.status === 204) return null;
    if (accept.includes("raw")) return res.text();
    return res.json();
  }

  return {
    mode: "github",
    label: `${repo}@${branch}`,
    repo,
    branch,
    async readFiles(paths) {
      const out = {};
      await Promise.all(
        paths.map(async (rel) => {
          checkPath(rel);
          const encoded = rel.split("/").map(encodeURIComponent).join("/");
          try {
            out[rel] = await gh("GET", `/contents/${encoded}?ref=${encodeURIComponent(branch)}`, undefined, "application/vnd.github.raw+json");
          } catch (e) {
            if (e.status === 404) out[rel] = null;
            else throw e;
          }
        }),
      );
      return out;
    },
    async writeFiles(files, message) {
      const entries = Object.entries(files);
      if (!entries.length) return { written: [], removed: [] };
      const ref = await gh("GET", refPath);
      const baseCommit = ref.object && ref.object.sha;
      if (!baseCommit) {
        const err = new Error("github_branch_missing");
        err.status = 404;
        throw err;
      }
      const commit = await gh("GET", `/git/commits/${baseCommit}`);
      const tree = [], removed = [];
      for (const [rel, value] of entries) {
        checkPath(rel);
        if (value === null) {
          // sha: null removes the path in the new tree (unpublished page).
          tree.push({ path: rel, mode: "100644", type: "blob", sha: null });
          removed.push(rel);
          continue;
        }
        const buf = Buffer.isBuffer(value) ? value : Buffer.from(String(value), "utf8");
        const blob = await gh("POST", "/git/blobs", { content: buf.toString("base64"), encoding: "base64" });
        tree.push({ path: rel, mode: "100644", type: "blob", sha: blob.sha });
      }
      const newTree = await gh("POST", "/git/trees", { base_tree: commit.tree.sha, tree });
      const newCommit = await gh("POST", "/git/commits", { message, tree: newTree.sha, parents: [baseCommit] });
      try {
        await gh("PATCH", refsPath, { sha: newCommit.sha, force: false });
      } catch (e) {
        if (e.status === 422 || e.status === 409) {
          const err = new Error("publish_conflict");
          err.code = "publish_conflict";
          err.status = 409;
          throw err;
        }
        throw e;
      }
      return { written: entries.filter(([, v]) => v !== null).map(([p]) => p), removed, commit: newCommit.sha, url: `https://github.com/${repo}/commit/${newCommit.sha}` };
    },
  };
}
